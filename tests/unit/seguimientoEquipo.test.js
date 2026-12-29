import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, res, next) => {
    const uid = req.headers.authorization;
    if (!uid) return res.status(401).json({});
    req.user = { uid, rol: 'lector' };
    return next();
  },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const M = {};
let app, mongo, equipo, ana, sesion;
const pedir = (metodo, ruta, user, body) => {
  const r = request(app)[metodo](ruta).set('Authorization', user);
  return body === undefined ? r : r.send(body);
};
const poner = (que, body, user = 'dt') =>
  pedir('put', `/seguimiento/${que}`, user, { equipo: String(equipo), jugador: String(ana), fecha: '2026-12-01', ...body });
const ver = async () => (await pedir('get', `/seguimiento?equipo=${equipo}`, 'dt')).body.jugadores[0];

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  M.Usuario = await cargar('models/Usuario.js');
  M.Equipo = await cargar('models/Equipo/Equipo.js');
  M.Miembro = await cargar('models/Equipo/MiembroEquipo.js');
  M.Jugador = await cargar('models/Jugador/Jugador.js');
  M.Contrato = await cargar('models/Jugador/JugadorEquipo.js');
  M.Entrenamiento = await cargar('models/Equipo/Entrenamiento.js');
  M.Asistencia = await cargar('models/Equipo/AsistenciaEntrenamiento.js');
  M.Estado = await cargar('models/Equipo/EstadoFisico.js');
  M.Evaluacion = await cargar('models/Equipo/EvaluacionTecnica.js');
  M.Etiquetas = await cargar('models/Equipo/EtiquetasJugador.js');
  app = express();
  app.use(express.json());
  app.use('/entrenamientos', await cargar('routes/Equipos/entrenamientos.js'));
  app.use('/seguimiento', await cargar('routes/Equipos/seguimiento.js'));
  await Promise.all(Object.values(M).map((m) => m.init()));
}, 120000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  equipo = new mongoose.Types.ObjectId();
  await M.Equipo.collection.insertOne({ _id: equipo, nombre: 'Lobos', creadoPor: 'jefa', administradores: ['jefa'] });
  for (const [usuarioId, rol] of [['dt', 'entrenador'], ['video', 'video_analista'], ['ana', 'jugador']]) {
    await M.Miembro.collection.insertOne({ equipo, usuarioId, rol, roles: [rol], permisos: [], estado: 'activo' });
  }
  ana = (await M.Jugador.collection.insertOne({ nombre: 'Ana', userId: 'ana' })).insertedId;
  await M.Contrato.collection.insertOne({ jugador: ana, equipo, estado: 'aceptado', desde: new Date('2020-01-01'), hasta: null });
  sesion = await M.Entrenamiento.create({ equipo, fecha: new Date(Date.now() - 864e5), creadoPor: 'dt' });
});

const asistencia = (fila, extra = {}) =>
  pedir('put', `/entrenamientos/${sesion._id}/asistencias`, 'dt', { asistencias: [{ jugadorId: String(ana), ...fila }], ...extra });

describe('asistencia: motivo, cierre y planilla', () => {
  it('guarda el motivo y el balance, y sólo los muestra al staff', async () => {
    expect((await asistencia({ estado: 'ausente', motivoFalta: 'lesion' }, { cierre: { bien: 'Tiros', mal: 'Catches' } })).status).toBe(200);
    const staff = (await pedir('get', `/entrenamientos/${sesion._id}`, 'video')).body;
    expect(staff.asistencias[0].motivoFalta).toBe('lesion');
    expect(staff.cierre).toMatchObject({ bien: 'Tiros', mal: 'Catches' });

    const jugador = (await pedir('get', `/entrenamientos/${sesion._id}`, 'ana')).body;
    expect(jugador.asistencias[0].motivoFalta).toBeNull();
    expect(jugador.cierre).toBeUndefined();
    const lista = (await pedir('get', `/entrenamientos?equipo=${equipo}`, 'ana')).body.entrenamientos;
    expect(lista[0].cierre).toBeUndefined();
    expect(JSON.stringify((await pedir('get', '/entrenamientos/mios', 'ana')).body)).not.toMatch(/lesion|Catches/);
  });

  it('una pantalla vieja no borra el motivo; marcar presente sí', async () => {
    await asistencia({ estado: 'ausente', motivoFalta: 'lesion' });
    await asistencia({ estado: 'justificado' });
    expect((await M.Asistencia.findOne().lean()).motivoFalta).toBe('lesion');
    await asistencia({ estado: 'presente', motivoFalta: 'lesion' });
    expect((await M.Asistencia.findOne().lean()).motivoFalta).toBeNull();
  });

  it('la planilla cruza jugadores con sesiones realizadas', async () => {
    await asistencia({ estado: 'ausente', motivoFalta: 'otro' });
    const r = (await pedir('get', `/entrenamientos/grilla?equipo=${equipo}`, 'dt')).body;
    expect(r.sesiones).toHaveLength(1);
    expect(r.jugadores[0].celdas[String(sesion._id)]).toEqual({ estado: 'ausente', motivoFalta: 'otro' });
    expect((await pedir('get', `/entrenamientos/grilla?equipo=${equipo}`, 'ana')).status).toBe(403);
  });
});

describe('seguimiento del plantel', () => {
  it('el estado vigente es el del último día, aunque se cargue uno anterior después', async () => {
    await poner('estado-fisico', { nivel: 'rojo', nota: 'Hombro', fecha: '2026-12-05' });
    await poner('estado-fisico', { nivel: 'verde', fecha: '2026-12-01' });
    expect((await ver()).estadoFisico).toEqual({ nivel: 'rojo', nota: 'Hombro', fecha: '2026-12-05' });
  });

  it('una evaluación por día: repetirla corrige, otro día suma a la evolución', async () => {
    await poner('evaluacion', { tiro: 2 });
    await poner('evaluacion', { tiro: 3, atrape: 4 });
    await poner('evaluacion', { tiro: 5, fecha: '2026-12-20' });
    const { evaluaciones } = await ver();
    expect(evaluaciones.map((e) => [e.fecha, e.tiro, e.atrape])).toEqual([['2026-12-01', 3, 4], ['2026-12-20', 5, null]]);
  });

  it('guarda etiquetas sin repetir y rechaza datos inválidos', async () => {
    await poner('etiquetas', { etiquetas: ['corner', 'corner', 'catcher'] });
    expect((await ver()).etiquetas).toEqual(['corner', 'catcher']);
    const ajeno = String(new mongoose.Types.ObjectId());
    for (const [que, body] of [
      ['etiquetas', { etiquetas: ['arquero'] }],
      ['evaluacion', { tiro: 6 }],
      ['evaluacion', {}],
      ['estado-fisico', { nivel: 'azul' }],
      ['estado-fisico', { nivel: 'verde', jugador: ajeno }],
    ]) expect((await poner(que, body)).status).toBe(400);
  });

  it('el jugador no lee ni escribe, el videoanalista sólo lee', async () => {
    expect((await pedir('get', `/seguimiento?equipo=${equipo}`, 'ana')).status).toBe(403);
    expect((await pedir('get', `/seguimiento?equipo=${equipo}`, 'video')).status).toBe(200);
    expect((await poner('evaluacion', { tiro: 3 }, 'video')).status).toBe(403);
  });
});
