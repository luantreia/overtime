import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { diasDelHorario, duracionEnMinutos, esDia, instanteEnZona, sumarDias, diaEnZona } from '../../src/utils/horarioSemanal.js';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, res, next) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({});
    const [uid, rol] = token.split(':');
    req.user = { uid, rol: rol || 'lector' };
    return next();
  },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const AR = 'America/Argentina/Buenos_Aires';
const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const M = {};
let app, mongo, generar, equipo, ana;
const pedir = (metodo, ruta, user, body) => {
  const r = request(app)[metodo](ruta).set('Authorization', user);
  return body === undefined ? r : r.send(body);
};
const hoy = () => diaEnZona(new Date(), AR);
const crear = (datos = {}, user = 'dt') =>
  pedir('post', '/entrenamientos/horarios', user, { equipo: String(equipo), dias: ['martes', 'jueves'], horaInicio: '20:00', horaFin: '22:00', lugar: 'Club', zonaHoraria: AR, ...datos });
const listar = async () => (await pedir('get', `/entrenamientos?equipo=${equipo}`, 'dt')).body.entrenamientos;

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  M.Usuario = await cargar('models/Usuario.js');
  M.Equipo = await cargar('models/Equipo/Equipo.js');
  M.Miembro = await cargar('models/Equipo/MiembroEquipo.js');
  M.Jugador = await cargar('models/Jugador/Jugador.js');
  M.Contrato = await cargar('models/Jugador/JugadorEquipo.js');
  M.Recurrente = await cargar('models/Actividad/ActividadRecurrente.js');
  M.Entrenamiento = await cargar('models/Equipo/Entrenamiento.js');
  M.Asistencia = await cargar('models/Equipo/AsistenciaEntrenamiento.js');
  M.Notificacion = await cargar('models/Notificacion.js');
  ({ generarEntrenamientos: generar } = await import('../../src/services/horariosEntrenamientoService.js'));
  app = express();
  app.use(express.json());
  app.use('/entrenamientos', await cargar('routes/Equipos/entrenamientos.js'));
  app.use('/recurrentes', await cargar('routes/Actividad/actividadRecurrente.js'));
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
  await M.Miembro.collection.insertOne({ equipoId: equipo, equipo, usuarioId: 'dt', rol: 'entrenador', roles: ['entrenador'], permisos: [], estado: 'activo' });
  await M.Usuario.collection.insertOne({ _id: 'ana', nombre: 'Ana', email: 'ana@x.com', rol: 'lector' });
  ana = (await M.Jugador.collection.insertOne({ nombre: 'Ana', userId: 'ana' })).insertedId;
  await M.Contrato.collection.insertOne({ jugador: ana, equipo, estado: 'aceptado', desde: new Date('2020-01-01'), hasta: null });
});

describe('cuentas del horario', () => {
  it('la hora es la del lugar, aunque en UTC sea otro día o cambie el horario de verano', () => {
    expect(instanteEnZona('2026-12-29', '22:00', AR).toISOString()).toBe('2026-12-30T01:00:00.000Z');
    expect(instanteEnZona('2027-01-05', '20:00', 'Europe/Vienna').toISOString()).toBe('2027-01-05T19:00:00.000Z');
    expect(instanteEnZona('2027-07-06', '20:00', 'Europe/Vienna').toISOString()).toBe('2027-07-06T18:00:00.000Z');
  });
  it('encuentra los días, y sabe cruzar la medianoche', () => {
    expect(diasDelHorario('martes', '2026-12-28', '2027-01-12')).toEqual(['2026-12-29', '2027-01-05', '2027-01-12']);
    expect(diasDelHorario('lunes', '2026-12-28', '2026-12-28')).toEqual(['2026-12-28']);
    expect([duracionEnMinutos('20:00', '21:30'), duracionEnMinutos('23:00', '00:30')]).toEqual([90, 90]);
    expect([esDia('2026-02-28'), esDia('2026-02-30'), esDia('x')]).toEqual([true, false, false]);
  });
});

describe('horarios fijos', () => {
  it('genera cuatro semanas con el plantel citado, sin repetir', async () => {
    const r = await crear();
    expect(r.status).toBe(201);
    expect(r.body.horarios).toHaveLength(2);
    const lista = await listar();
    expect(lista.length).toBe(r.body.entrenamientos);
    expect(lista.length).toBeGreaterThanOrEqual(7);
    expect(lista[0]).toMatchObject({ lugar: 'Club', duracionMinutos: 120, estado: 'programado', asistencia: { convocado: 1 } });
    expect(await generar()).toBe(0);
    await Promise.all([M.Entrenamiento.deleteMany({}), M.Asistencia.deleteMany({})]);
    await Promise.all([generar(), generar()]);
    expect(await M.Entrenamiento.countDocuments()).toBe(lista.length);
    expect(await M.Asistencia.countDocuments()).toBe(lista.length);
  });
  it('avisa una sola vez, no una por entrenamiento', async () => {
    await crear();
    await new Promise((r) => setTimeout(r, 200));
    const avisos = await M.Notificacion.find().lean();
    expect(avisos.map((a) => a.mensaje)).toEqual(['Se entrena los martes y los jueves a las 20:00, en Club.']);
  });
  it('cambiar la hora conserva las respuestas; cambiar el día los mueve', async () => {
    const { body } = await crear({ dias: ['martes'] });
    const id = body.horarios[0]._id;
    const [mio] = (await pedir('get', '/entrenamientos/mios', 'ana')).body.entrenamientos;
    expect(mio).toMatchObject({ semanal: true });
    expect((await pedir('put', `/entrenamientos/${mio._id}/respuesta`, 'ana', { respuesta: 'voy' })).status).toBe(200);
    expect((await pedir('put', `/entrenamientos/horarios/${id}`, 'dt', { horaInicio: '19:00', horaFin: '20:00' })).status).toBe(200);
    const movido = (await pedir('get', '/entrenamientos/mios', 'ana')).body.entrenamientos.find((e) => e._id === mio._id);
    expect(movido).toMatchObject({ respuesta: 'voy', duracionMinutos: 60 });
    expect(new Date(mio.fecha) - new Date(movido.fecha)).toBe(3600000);
    await pedir('put', `/entrenamientos/horarios/${id}`, 'dt', { diaSemana: 'viernes' });
    expect(new Set((await listar()).map((e) => new Date(e.fecha).getUTCDay()))).toEqual(new Set([5]));
  });
  it('lo cambiado un solo día queda como está, y lo borrado no vuelve', async () => {
    const { body } = await crear({ dias: ['martes'] });
    const [ultimo, otro] = await listar();
    await pedir('put', `/entrenamientos/${ultimo._id}`, 'dt', { lugar: 'Plaza' });
    await pedir('delete', `/entrenamientos/${otro._id}`, 'dt');
    await pedir('put', `/entrenamientos/horarios/${body.horarios[0]._id}`, 'dt', { lugar: 'Gimnasio' });
    const lista = await listar();
    expect(lista.find((e) => e._id === ultimo._id).lugar).toBe('Plaza');
    expect(lista.filter((e) => e.lugar === 'Gimnasio')).toHaveLength(lista.length - 1);
    expect(lista.map((e) => e.diaOriginal)).not.toContain(otro.diaOriginal);
  });
  it('termina en la fecha elegida, y al terminarlo queda el historial', async () => {
    const { body } = await crear({ dias: ['martes'], hasta: sumarDias(hoy(), 13) });
    expect((await listar()).length).toBeLessThanOrEqual(2);
    const viejo = await M.Entrenamiento.create({ equipo, fecha: new Date('2026-01-01'), estado: 'realizado', creadoPor: 'dt', origenRecurrente: body.horarios[0]._id, diaOriginal: '2026-01-01' });
    expect((await pedir('delete', `/entrenamientos/horarios/${body.horarios[0]._id}`, 'dt')).status).toBe(204);
    expect((await listar()).map((e) => e._id)).toEqual([String(viejo._id)]);
  });
  it('rechaza datos incompletos y horarios repetidos', async () => {
    expect((await crear({ dias: [] })).status).toBe(400);
    expect((await crear({ dias: ['feriado'] })).status).toBe(400);
    expect((await crear({ horaInicio: '25:00' })).status).toBe(400);
    expect((await crear({ tipo: 'inventado' })).status).toBe(400);
    expect((await crear({ hasta: '2020-01-01' })).status).toBe(400);
    expect((await crear()).status).toBe(201);
    expect((await crear()).status).toBe(409);
  });
});

describe('sólo para el equipo', () => {
  it('quien no es del equipo no los ve ni los toca, tampoco por actividades', async () => {
    const id = (await crear()).body.horarios[0]._id;
    expect((await pedir('get', `/entrenamientos/horarios?equipo=${equipo}`, 'ajeno')).status).toBe(403);
    expect((await crear({}, 'ajeno')).status).toBe(403);
    expect((await crear({}, 'ana')).status).toBe(403);
    expect((await pedir('put', `/entrenamientos/horarios/${id}`, 'ajeno', { lugar: 'x' })).status).toBe(403);
    expect((await pedir('delete', `/entrenamientos/horarios/${id}`, 'ajeno')).status).toBe(403);
    expect((await pedir('get', '/entrenamientos/mios', 'ajeno')).body.entrenamientos).toEqual([]);
    for (const user of ['ajeno', 'super:admin']) {
      expect((await pedir('get', '/recurrentes', user)).body).toEqual([]);
      expect((await pedir('get', `/recurrentes/${id}`, user)).status).toBe(404);
    }
    expect((await pedir('get', '/recurrentes/publicas', 'ajeno')).body).toEqual([]);
  });
  it('una actividad oculta la ve sólo quien la administra', async () => {
    await M.Recurrente.create({ nombre: 'Interna', tipo: 'jornada', diaSemana: 'lunes', horaInicio: '10:00', horaFin: '11:00', visibilidadPublica: false, creadoPor: 'jefa' });
    const cuantas = async (user) => (await pedir('get', '/recurrentes', user)).body.length;
    expect([await cuantas('ajeno'), await cuantas('jefa'), await cuantas('super:admin')]).toEqual([0, 1, 1]);
  });
});

describe('abierto a gente nueva', () => {
  let Sede;
  const publicas = async () => (await pedir('get', '/recurrentes/publicas', 'ajeno')).body;
  beforeAll(async () => { Sede = await cargar('models/Sede/Sede.js'); });
  beforeEach(async () => {
    await Sede.deleteMany({});
    await Sede.create({ nombre: 'Club Lynch', creadoPor: 'x' });
  });

  it('sólo se puede abrir en una sede registrada', async () => {
    const mal = await crear({ abierto: true, lugar: 'La plaza' });
    expect(mal.status).toBe(400);
    expect(mal.body.error).toMatch(/sedes de la lista/);
    expect(await M.Recurrente.countDocuments()).toBe(0);
  });

  it('se ve afuera con el nombre del equipo, y al cerrarlo deja de verse', async () => {
    const { body } = await crear({ abierto: true, lugar: 'club lynch', dias: ['martes'] });
    const [r] = await publicas();
    expect(r).toMatchObject({ nombre: 'Entrenamiento de Lobos', diaSemana: 'martes', horaInicio: '20:00', equipo: { nombre: 'Lobos' } });
    expect(r.creadoPor).toBeUndefined();
    expect((await pedir('get', '/recurrentes', 'root:admin')).body).toHaveLength(1);
    expect((await pedir('put', `/recurrentes/${r._id}`, 'root:admin', { nombre: 'X' })).status).toBe(404);

    await pedir('put', `/entrenamientos/horarios/${body.horarios[0]._id}`, 'dt', { abierto: false });
    expect(await publicas()).toEqual([]);
    expect((await M.Recurrente.findOne().lean()).visibilidadPublica).toBe(false);
  });

  it('mudarlo a un lugar sin registrar pide cerrarlo antes', async () => {
    const { body } = await crear({ abierto: true, lugar: 'Club Lynch', dias: ['martes'] });
    const ruta = `/entrenamientos/horarios/${body.horarios[0]._id}`;
    expect((await pedir('put', ruta, 'dt', { lugar: 'La plaza' })).status).toBe(400);
    expect((await pedir('put', ruta, 'dt', { lugar: 'La plaza', abierto: false })).status).toBe(200);
  });

  it('avisa los días suspendidos o cambiados, para no mandar gente en vano', async () => {
    await crear({ abierto: true, lugar: 'Club Lynch', dias: ['martes'] });
    const [primero, segundo] = await M.Entrenamiento.find().sort({ fecha: 1 }).lean();
    await M.Entrenamiento.updateOne({ _id: primero._id }, { estado: 'cancelado' });
    await M.Entrenamiento.updateOne({ _id: segundo._id }, { modificado: true });
    expect((await publicas())[0].excepciones.sort()).toEqual([primero.diaOriginal, segundo.diaOriginal].sort());
  });
});
