import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, res, next) => {
    const uid = req.headers.authorization;
    if (!uid) return res.status(401).json({});
    req.user = { uid, id: uid, rol: 'lector' };
    return next();
  },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const M = {};
let app, mongo, org, liga, osos, marvin;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const rutas = {
    Org: 'Organizacion', Competencia: 'Competencia/Competencia', Temporada: 'Competencia/Temporada', Fase: 'Competencia/Fase', Equipo: 'Equipo/Equipo',
    EP: 'Equipo/EquipoPartido', PF: 'Equipo/ParticipacionFase', Partido: 'Partido/Partido', Set: 'Partido/SetPartido', Sede: 'Sede/Sede',
    Asignacion: 'Partido/AsignacionPartido', Confirmacion: 'Partido/ConfirmacionResultado', Usuario: 'Usuario', Jugador: 'Jugador/Jugador', Aviso: 'Notificacion', Conv: 'Equipo/Convocatoria',
  };
  for (const [k, v] of Object.entries(rutas)) M[k] = await cargar(`models/${v}.js`);
  app = express();
  app.use(express.json());
  app.use('/partidos', await cargar('routes/partidos.js'));
  app.use('/asignaciones', await cargar('routes/Partido/asignacionesPartido.js'));
  app.use('/jugadores', await cargar('routes/Jugadores/jugadores.js'));
  app.use('/confirmaciones', await cargar('routes/Partido/confirmacionesResultado.js'));
  await Promise.all(Object.values(M).map((m) => m.syncIndexes()));
  jest.spyOn(console, 'log').mockImplementation(() => {});
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

const pedir = (metodo, ruta, quien, body) => {
  const r = request(app)[metodo](ruta);
  if (quien) r.set('Authorization', quien);
  return body ? r.send(body) : r;
};
/** Los avisos y la confirmación se hacen en segundo plano. */
const hasta = async (fn) => {
  for (let i = 0; i < 100; i += 1) {
    const v = await fn();
    if (v) return v;
    await new Promise((ok) => { setTimeout(ok, 30); });
  }
  throw new Error('No pasó a tiempo');
};
const reposar = () => new Promise((ok) => { setTimeout(ok, 250); });
const partido = (extra = {}) => M.Partido.create({
  competencia: liga._id, modalidad: 'Foam', categoria: 'Mixto', fecha: new Date(), equipoLocal: osos._id, equipoVisitante: marvin._id, creadoPor: 'jefa', ...extra,
});

beforeEach(async () => {
  await reposar();
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  await M.Usuario.collection.insertMany(['jefa', 'ana', 'beto', 'caro', 'dani', 'extra'].map((u) => ({ _id: u, nombre: u.toUpperCase(), email: `${u}@x.com`, rol: 'lector' })));
  org = await M.Org.create({ nombre: 'Asociación', creadoPor: 'jefa', administradores: ['jefa'] });
  liga = await M.Competencia.create({
    nombre: 'Liga', organizacion: org._id, modalidad: 'Foam', categoria: 'Mixto', tipo: 'liga', fechaInicio: new Date(), creadoPor: 'jefa', administradores: ['jefa'],
  });
  osos = await M.Equipo.create({ nombre: 'Osos', creadoPor: 'dtOsos' });
  marvin = await M.Equipo.create({ nombre: 'Marvin', creadoPor: 'dtMarvin' });
});

describe('cuerpo arbitral', () => {
  const COMPLETO = [
    { rol: 'arbitro', usuarioId: 'ana' }, { rol: 'arbitro_segundo', usuarioId: 'beto' }, { rol: 'arbitro_linea', usuarioId: 'caro' }, { rol: 'planillero', usuarioId: 'dani' },
  ];
  const guardar = (partidos, puestos, quien = 'jefa') => pedir('put', '/asignaciones/cuerpo', quien, { partidos: partidos.map((p) => p._id), puestos });
  const cuerpo = async (p) => (await M.Asignacion.find({ partido: p._id }).sort('rol').lean()).map((a) => `${a.rol}:${a.usuarioId}`);

  it('lo guarda en varios partidos, avisa, y después sólo toca lo que cambia', async () => {
    const [a, b] = [await partido(), await partido({ fecha: new Date(Date.now() + 3 * 3600000) })];
    expect((await guardar([a, b], COMPLETO)).body).toEqual({ ok: true, avisos: [] });
    expect(await cuerpo(b)).toEqual(['arbitro:ana', 'arbitro_linea:caro', 'arbitro_segundo:beto', 'planillero:dani']);
    await hasta(async () => (await M.Aviso.countDocuments({ tipo: 'arbitraje-asignado' })) === 8);

    await M.Asignacion.create({ partido: a._id, usuarioId: 'extra', rol: 'transmision', creadoPor: 'jefa' });
    const antes = await M.Asignacion.findOne({ partido: a._id, rol: 'arbitro' });
    await guardar([a], [{ rol: 'arbitro', usuarioId: 'ana' }, { rol: 'arbitro_segundo', usuarioId: 'extra' }]);
    expect(await cuerpo(a)).toEqual(['arbitro:ana', 'arbitro_segundo:extra', 'transmision:extra']);
    expect((await M.Asignacion.findOne({ partido: a._id, rol: 'arbitro' })).id).toBe(antes.id);
    expect(await cuerpo(b)).toHaveLength(4);
  });

  it('avisa si alguien tiene dos partidos a la misma hora, sin impedirlo', async () => {
    const [a, b] = [await partido(), await partido()];
    await guardar([a], [{ rol: 'arbitro', usuarioId: 'ana' }]);
    const r = await guardar([b], [{ rol: 'arbitro', usuarioId: 'ana' }]);
    expect(r.body.avisos).toHaveLength(1);
    expect(r.body.avisos[0]).toContain('ANA tiene dos partidos a la misma hora');
    expect(await cuerpo(b)).toEqual(['arbitro:ana']);
  });

  it('rechaza lo inválido sin guardar nada', async () => {
    const p = await partido();
    const ajeno = await partido({ competencia: undefined });
    const casos = [
      [[p], [{ rol: 'arbitro', usuarioId: 'ana' }, { rol: 'arbitro', usuarioId: 'beto' }], 'jefa', 400],
      [[p], [{ rol: 'arbitro', usuarioId: 'ana' }, { rol: 'arbitro_linea', usuarioId: 'ana' }], 'jefa', 400],
      [[p], [{ rol: 'veedor', usuarioId: 'ana' }], 'jefa', 400],
      [[p], [{ rol: 'arbitro', usuarioId: 'nadie' }], 'jefa', 400],
      [[p, ajeno], [{ rol: 'arbitro', usuarioId: 'ana' }], 'jefa', 400],
      [[p], [{ rol: 'arbitro', usuarioId: 'ana' }], 'ana', 403],
    ];
    for (const [partidos, puestos, quien, status] of casos) expect((await guardar(partidos, puestos, quien)).status).toBe(status);
    expect(await M.Asignacion.countDocuments()).toBe(0);
  });

  it('el principal carga el resultado; el juez de línea no', async () => {
    const p = await partido();
    await guardar([p], COMPLETO);
    const cargarlo = (quien) => pedir('put', `/partidos/${p._id}`, quien, { marcadorLocal: 2, marcadorVisitante: 1, estado: 'en_juego' });
    expect((await cargarlo('caro')).status).toBe(403);
    expect((await cargarlo('ana')).status).toBe(200);
  });

  it('si el partido cambia de día, el acceso se corre y se avisa', async () => {
    const p = await partido();
    await guardar([p], [{ rol: 'arbitro', usuarioId: 'ana' }]);
    const fecha = new Date(Date.now() + 10 * 86400000);
    await pedir('put', `/partidos/${p._id}`, 'jefa', { fecha });
    await hasta(async () => (await M.Asignacion.findOne({ partido: p._id })).hasta > fecha);
    await hasta(() => M.Aviso.exists({ usuario: 'ana', tipo: 'arbitraje-cambiado' }));
  });

  it('un partido sin hora: el acceso vale todo ese día y no choca con otros', async () => {
    const dia = new Date('2030-03-09T00:00:00Z');
    const [a, b] = [await partido({ fecha: dia }), await partido({ fecha: dia })];
    const r = await guardar([a, b], [{ rol: 'arbitro', usuarioId: 'ana' }]);
    expect(r.body.avisos).toEqual([]);
    expect((await M.Asignacion.findOne({ partido: a._id })).hasta.toISOString()).toBe('2030-03-10T02:59:59.999Z');
    const aviso = await hasta(() => M.Aviso.findOne({ usuario: 'ana' }));
    expect(aviso.mensaje).toMatch(/09.0?3/);
  });

  it('la ficha pública muestra puesto y nombre, sin email ni cuenta, y enlaza a su ficha', async () => {
    const p = await partido();
    const ficha = await M.Jugador.create({ nombre: 'Ana', creadoPor: 'jefa', userId: 'ana' });
    await guardar([p], COMPLETO.slice(0, 2));
    expect((await pedir('get', `/asignaciones/publico/${p._id}`)).body).toEqual([
      { rol: 'arbitro', puesto: 'Árbitro principal', nombre: 'ANA', jugador: ficha.id }, { rol: 'arbitro_segundo', puesto: 'Segundo árbitro', nombre: 'BETO', jugador: null },
    ]);
  });

  it('los partidos terminados suman en la ficha del jugador', async () => {
    const ficha = await M.Jugador.create({ nombre: 'Ana', creadoPor: 'jefa', userId: 'ana' });
    const libre = await M.Jugador.create({ nombre: 'Otra', creadoPor: 'jefa' });
    const [viejo, nuevo, mesa, futuro, corregido] = [
      await partido({ fecha: new Date('2026-03-01T18:00:00Z') }), await partido({ fecha: new Date('2026-04-01T18:00:00Z') }),
      await partido({ fecha: new Date('2026-02-01T18:00:00Z') }), await partido({ fecha: new Date('2030-01-01T18:00:00Z') }), await partido({ fecha: new Date('2026-01-01T18:00:00Z') }),
    ];
    await guardar([viejo, futuro, corregido], [{ rol: 'arbitro', usuarioId: 'ana' }]);
    await guardar([nuevo], [{ rol: 'arbitro_linea', usuarioId: 'ana' }, { rol: 'planillero', usuarioId: 'ana' }, { rol: 'arbitro', usuarioId: 'beto' }]);
    await guardar([mesa], [{ rol: 'planillero', usuarioId: 'ana' }]);
    await M.Asignacion.create({ partido: viejo._id, usuarioId: 'ana', rol: 'transmision', creadoPor: 'jefa' });
    await M.Partido.updateMany({ _id: { $ne: futuro._id } }, { $set: { estado: 'finalizado' } });
    // Al final dirigió otra persona: la organización lo corrige y deja de sumar.
    await guardar([corregido], [{ rol: 'arbitro', usuarioId: 'beto' }]);

    const { body } = await pedir('get', `/jugadores/${ficha._id}/arbitraje`);
    expect(body.dirigidos).toBe(2);
    expect(body.puestos.map((p) => [p.puesto, p.cantidad])).toEqual([['Árbitro principal', 1], ['Juez de línea', 1], ['Planillero', 2]]);
    expect(body.partidos.map((p) => [p.partido.id, p.puestos])).toEqual([
      [nuevo.id, ['Juez de línea', 'Planillero']], [viejo.id, ['Árbitro principal']], [mesa.id, ['Planillero']],
    ]);
    expect(body.partidos[0].partido).toMatchObject({ equipoLocal: { nombre: 'Osos' }, competencia: { nombre: 'Liga' } });
    expect(JSON.stringify(body)).not.toContain('@');

    expect((await pedir('get', `/jugadores/${libre._id}/arbitraje`)).body).toEqual({ dirigidos: 0, puestos: [], partidos: [] });
    expect((await pedir('get', `/jugadores/${org._id}/arbitraje`)).status).toBe(404);
  });
});

describe('confirmación del resultado', () => {
  const terminar = async (p, l = 3, v = 1) => {
    await pedir('put', `/partidos/${p._id}`, 'jefa', { marcadorLocal: l, marcadorVisitante: v, estado: 'finalizado', marcadorModificadoManualmente: true });
    return hasta(() => M.Confirmacion.findOne({ partido: p._id, marcadorLocal: l, marcadorVisitante: v }));
  };
  const responder = (p, equipo, quien, respuesta, extra = {}) => pedir('post', `/confirmaciones/${p._id}/respuesta`, quien, { equipo: equipo._id, respuesta, marcadorLocal: 3, marcadorVisitante: 1, ...extra });
  const resolver = (p, quien, body) => pedir('post', `/confirmaciones/${p._id}/resolucion`, quien, body);
  const pendientes = async (equipo, quien) => (await pedir('get', `/confirmaciones?equipo=${equipo._id}`, quien)).body;
  const reclamos = async (quien = 'jefa') => (await pedir('get', `/confirmaciones/reclamos?organizacion=${org._id}`, quien)).body;

  it('les pregunta a los dos equipos y cada uno responde por el suyo', async () => {
    const p = await partido();
    await terminar(p);
    await hasta(async () => (await M.Aviso.distinct('usuario', { tipo: 'resultado-confirmar' })).length === 2);
    expect(await pendientes(osos, 'dtOsos')).toMatchObject([{ respuesta: 'pendiente', local: { nombre: 'Osos', marcador: 3 }, visitante: { nombre: 'Marvin', marcador: 1 } }]);
    expect((await responder(p, osos, 'dtMarvin', 'confirmado')).status).toBe(403);
    expect((await responder(p, osos, 'dtOsos', 'confirmado')).status).toBe(200);
    expect(await pendientes(osos, 'dtOsos')).toEqual([]);
    expect(await pendientes(marvin, 'dtMarvin')).toHaveLength(1);
    expect(await reclamos()).toEqual([]);
  });

  it('no pregunta por amistosos, ranked ni partidos viejos', async () => {
    const casos = [await partido({ competencia: undefined }), await partido({ isRanked: true }), await partido({ fecha: new Date(Date.now() - 30 * 86400000) })];
    for (const p of casos) await pedir('put', `/partidos/${p._id}`, 'jefa', { marcadorLocal: 2, marcadorVisitante: 0, estado: 'finalizado' });
    await reposar();
    expect(await M.Confirmacion.countDocuments()).toBe(0);
  });

  it('un reclamo lleva motivo, lo ve la organización y al corregirlo cambia el partido', async () => {
    const p = await partido();
    await terminar(p);
    expect((await responder(p, marvin, 'dtMarvin', 'reclamado')).status).toBe(400);
    expect((await responder(p, marvin, 'dtMarvin', 'reclamado', { motivo: 'Fue 3 a 2' })).status).toBe(200);
    expect(await reclamos()).toMatchObject([{ respuestas: [{ lado: 'local', estado: 'pendiente' }, { lado: 'visitante', estado: 'reclamado', motivo: 'Fue 3 a 2' }] }]);
    expect(await reclamos('dtOsos')).toEqual([]);

    expect((await resolver(p, 'dtMarvin', { accion: 'mantenido' })).status).toBe(403);
    expect((await resolver(p, 'jefa', { accion: 'corregido', marcadorLocal: 3, marcadorVisitante: 1 })).status).toBe(400);
    expect((await resolver(p, 'jefa', { accion: 'corregido', marcadorLocal: 3, marcadorVisitante: 2, nota: 'Revisado' })).status).toBe(200);
    expect(await M.Partido.findById(p._id).lean()).toMatchObject({ marcadorLocal: 3, marcadorVisitante: 2, estado: 'finalizado' });
    await hasta(async () => (await M.Aviso.countDocuments({ tipo: 'resultado-resuelto' })) === 2);
    await reposar();
    expect(await M.Aviso.countDocuments({ tipo: 'resultado-resuelto' })).toBe(2);
    expect(await reclamos()).toEqual([]);
    expect((await resolver(p, 'jefa', { accion: 'mantenido' })).status).toBe(409);
    expect((await responder(p, osos, 'dtOsos', 'reclamado', { motivo: 'x', marcadorVisitante: 2 })).status).toBe(409);
  });

  it('corregirlo desde el partido también cierra el reclamo', async () => {
    const p = await partido();
    await terminar(p);
    await responder(p, marvin, 'dtMarvin', 'reclamado', { motivo: 'Fue 3 a 2' });
    await terminar(p, 3, 2);
    expect((await M.Confirmacion.findOne({ partido: p._id })).resolucion.accion).toBe('corregido');
  });

  it('nadie confirma un resultado que no vio, y si cambia después de confirmarlo se vuelve a preguntar', async () => {
    const p = await partido();
    await terminar(p);
    await responder(p, osos, 'dtOsos', 'confirmado');
    await terminar(p, 2, 2);
    expect(await pendientes(osos, 'dtOsos')).toHaveLength(1);
    expect((await responder(p, osos, 'dtOsos', 'confirmado')).status).toBe(409);
  });

  it('vencido el plazo queda firme, pero un reclamo a tiempo sigue abierto', async () => {
    const [a, b] = [await partido(), await partido()];
    await terminar(a);
    await terminar(b);
    await responder(b, marvin, 'dtMarvin', 'reclamado', { motivo: 'Mal cargado' });
    await M.Confirmacion.updateMany({}, { vence: new Date(Date.now() - 1000) });
    expect((await responder(a, osos, 'dtOsos', 'reclamado', { motivo: 'Tarde' })).status).toBe(409);
    expect(await pendientes(osos, 'dtOsos')).toEqual([]);
    expect(await reclamos()).toHaveLength(1);
    expect((await responder(b, marvin, 'dtMarvin', 'confirmado')).status).toBe(200);
    expect(await reclamos()).toEqual([]);
  });

  it('el reclamo no sale en la ficha pública del partido', async () => {
    const p = await partido();
    await terminar(p);
    await responder(p, marvin, 'dtMarvin', 'reclamado', { motivo: 'SECRETO' });
    expect(JSON.stringify((await pedir('get', `/partidos/${p._id}`)).body)).not.toContain('SECRETO');
  });
});
