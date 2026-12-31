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
let app, mongo, org, liga, fase, equipos;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const rutas = {
    Org: 'Organizacion', Miembro: 'Organizacion/MiembroOrganizacion', Competencia: 'Competencia/Competencia', Temporada: 'Competencia/Temporada', Fase: 'Competencia/Fase',
    Equipo: 'Equipo/Equipo', EP: 'Equipo/EquipoPartido', PT: 'Equipo/ParticipacionTemporada', PF: 'Equipo/ParticipacionFase', Partido: 'Partido/Partido',
    Asignacion: 'Partido/AsignacionPartido', Designacion: 'Partido/DesignacionArbitral', Usuario: 'Usuario', Jugador: 'Jugador/Jugador', Contrato: 'Jugador/JugadorEquipo', Aviso: 'Notificacion',
  };
  for (const [k, v] of Object.entries(rutas)) M[k] = await cargar(`models/${v}.js`);
  app = express();
  app.use(express.json());
  app.use('/partidos', await cargar('routes/partidos.js'));
  app.use('/asignaciones', await cargar('routes/Partido/asignacionesPartido.js'));
  app.use('/arbitros', await cargar('routes/Partido/arbitros.js'));
  app.use('/fases', await cargar('routes/Competencias/fases.js'));
  await Promise.all(Object.values(M).map((m) => m.syncIndexes()));
  jest.spyOn(console, 'log').mockImplementation(() => {});
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

const pedir = (metodo, ruta, quien, body) => {
  const r = request(app)[metodo](ruta).set('Authorization', quien);
  return body ? r.send(body) : r;
};
const hasta = async (fn) => {
  for (let i = 0; i < 100; i += 1) {
    const v = await fn();
    if (v) return v;
    await new Promise((ok) => { setTimeout(ok, 30); });
  }
  throw new Error('No pasó a tiempo');
};
const HORA = 3600000;
const partido = (local, visitante, extra = {}) => M.Partido.create({
  competencia: liga._id, temporada: fase.temporada, fase: fase._id, modalidad: 'Foam', categoria: 'Mixto', fecha: new Date(Date.now() + 48 * HORA),
  equipoLocal: equipos[local]._id, equipoVisitante: equipos[visitante]._id, creadoPor: 'jefa', ...extra,
});
/** La regla del ejemplo: un equipo pone 2 líneas y el cronometrista, otro 2 líneas y la mesa. */
const PONE_A = [{ rol: 'arbitro_linea', cantidad: 2 }, { rol: 'cronometrista', cantidad: 1 }];
const PONE_B = [{ rol: 'arbitro_linea', cantidad: 2 }, { rol: 'mesa', cantidad: 1 }];
const PRINCIPALES = [{ rol: 'arbitro', usuarioId: 'ana' }, { rol: 'arbitro_segundo', usuarioId: 'beto' }];
const cuerpo = (p, puestos, designados, quien = 'jefa') => pedir('put', '/asignaciones/cuerpo', quien, {
  partidos: [p._id], puestos, ...(designados ? { equipos: designados.map(([e, pone]) => ({ equipo: equipos[e]._id, puestos: pone })) } : {}),
});
const designacion = (p, e) => M.Designacion.findOne({ partido: p._id, equipo: equipos[e]._id }).lean();
const contrato = async (uid, equipo) => {
  const j = await M.Jugador.create({ nombre: `Ficha ${uid}`, creadoPor: 'jefa', ...(uid === 'sin' ? {} : { userId: uid }) });
  await M.Contrato.create({ jugador: j._id, equipo: equipos[equipo]._id, origen: 'equipo', creadoPor: 'jefa' });
  return j;
};

beforeEach(async () => {
  await new Promise((ok) => { setTimeout(ok, 250); });
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  await M.Usuario.collection.insertMany(['jefa', 'ana', 'beto', 'dtA', 'dtB', 'dtC', 'dtD', 'dtE', 'a1', 'a2', 'a3', 'a4', 'nuevo']
    .map((u) => ({ _id: u, nombre: u.toUpperCase(), email: `${u}@x.com`, rol: 'lector', emailVerificado: u !== 'a4' })));
  org = await M.Org.create({ nombre: 'Asociación', creadoPor: 'jefa', administradores: ['jefa'] });
  liga = await M.Competencia.create({ nombre: 'Liga', organizacion: org._id, modalidad: 'Foam', categoria: 'Mixto', tipo: 'liga', fechaInicio: new Date(), creadoPor: 'jefa', administradores: ['jefa'] });
  const temporada = await M.Temporada.create({ nombre: '2027', competencia: liga._id, fechaInicio: new Date(), creadoPor: 'jefa' });
  fase = await M.Fase.create({ nombre: 'Regular', temporada: temporada._id, tipo: 'liga', orden: 1, creadoPor: 'jefa', administradores: ['jefa'] });
  equipos = {};
  for (const e of 'ABCDE') {
    equipos[e] = await M.Equipo.create({ nombre: `Equipo ${e}`, creadoPor: `dt${e}` });
    const pt = await M.PT.create({ equipo: equipos[e]._id, temporada: temporada._id, creadoPor: 'jefa' });
    await M.PF.create({ participacionTemporada: pt._id, fase: fase._id });
  }
});

describe('equipos designados', () => {
  it('juegan C y D: la organización pone principal y segundo, A y B ponen el resto', async () => {
    const p = await partido('C', 'D');
    expect((await cuerpo(p, PRINCIPALES, [['A', PONE_A], ['B', PONE_B]])).body).toEqual({ ok: true, avisos: [] });
    expect(await M.Designacion.countDocuments({ partido: p._id })).toBe(2);
    const aviso = await hasta(() => M.Aviso.findOne({ usuario: 'dtA', tipo: 'arbitraje-equipo' }));
    expect(aviso).toMatchObject({ app: 'dt', mensaje: expect.stringContaining('Juez de línea x2, Cronometrista') });

    await contrato('a1', 'A');
    await contrato('a2', 'A');
    await contrato('sin', 'A');
    const d = await designacion(p, 'A');
    const { body } = await pedir('get', `/arbitros/equipo/${equipos.A._id}`, 'dtA');
    expect(body).toMatchObject({ puedeElegir: true, sinCuenta: ['Ficha sin'], designaciones: [{ partido: { local: 'Equipo C', visitante: 'Equipo D' } }] });
    expect(body.candidatos.map((c) => c.usuarioId).sort()).toEqual(['a1', 'a2', 'dtA']);

    const elegir = (personas, quien = 'dtA') => pedir('put', `/arbitros/designaciones/${d._id}/personas`, quien, { personas });
    const linea = (usuarioId) => ({ rol: 'arbitro_linea', usuarioId });
    expect((await elegir([linea('a1'), linea('a2'), { rol: 'cronometrista', usuarioId: 'dtA' }])).status).toBe(200);
    await hasta(() => M.Aviso.exists({ usuario: 'a1', tipo: 'arbitraje-asignado' }));
    for (const [personas, quien, status] of [
      [[linea('a1'), linea('a1')], 'dtA', 400], [[linea('beto')], 'dtA', 400], [[{ rol: 'arbitro', usuarioId: 'a1' }], 'dtA', 400],
      [[linea('a1'), linea('a2'), linea('dtA')], 'dtA', 400], [[linea('a1')], 'dtB', 403], [[linea('a1')], 'a1', 403],
    ]) expect((await elegir(personas, quien)).status).toBe(status);
    expect(await M.Asignacion.countDocuments({ partido: p._id })).toBe(5);

    // Cambiar a los propios no toca a los del equipo; sin `equipos`, los designados quedan.
    await cuerpo(p, [{ rol: 'arbitro', usuarioId: 'beto' }]);
    expect(await M.Asignacion.countDocuments({ partido: p._id, equipo: equipos.A._id })).toBe(3);
    // Pedirle menos deja a quien se anotó primero; sacarlo se lleva a su gente.
    await cuerpo(p, PRINCIPALES, [['A', [{ rol: 'arbitro_linea', cantidad: 1 }]]]);
    expect((await M.Asignacion.find({ equipo: equipos.A._id }).lean()).map((a) => a.usuarioId)).toEqual(['a1']);
    await cuerpo(p, PRINCIPALES, []);
    expect(await M.Asignacion.countDocuments({ equipo: { $ne: null } })).toBe(0);
    await hasta(() => M.Aviso.exists({ usuario: 'dtA', titulo: 'Tu equipo ya no tiene que arbitrar' }));
  });

  it('rechaza lo que no cierra sin guardar nada', async () => {
    const p = await partido('C', 'D');
    const casos = [
      [PRINCIPALES, [['C', PONE_A]]], [PRINCIPALES, [['A', PONE_A], ['A', PONE_B]]], [PRINCIPALES, [['A', []]]],
      [PRINCIPALES, [['A', PONE_A], ['B', PONE_A]]], // dos cronometristas
      [[...PRINCIPALES, { rol: 'arbitro_linea', usuarioId: 'nuevo' }], [['A', PONE_A], ['B', PONE_B]]], // cinco líneas
      [PRINCIPALES, [['A', [{ rol: 'arbitro_linea', cantidad: 1.5 }]]]], [PRINCIPALES, [['A', [{ rol: 'veedor', cantidad: 1 }]]]],
    ];
    for (const [puestos, designados] of casos) expect((await cuerpo(p, puestos, designados)).status).toBe(400);
    expect((await cuerpo(p, PRINCIPALES, [['A', PONE_A]], 'dtA')).status).toBe(403);
    expect(await M.Designacion.countDocuments()).toBe(0);
    expect(await M.Asignacion.countDocuments()).toBe(0);
    // Los lugares que ya pone un equipo cuentan aunque el pedido no los nombre.
    await cuerpo(p, [], [['A', PONE_A]]);
    expect((await cuerpo(p, [{ rol: 'cronometrista', usuarioId: 'ana' }])).status).toBe(400);
  });

  it('avisa si el equipo juega a esa hora, sin impedirlo', async () => {
    const p = await partido('C', 'D');
    await partido('A', 'E', { fecha: new Date(+p.fecha + HORA / 2) });
    const { body } = await cuerpo(p, [], [['A', PONE_A]]);
    expect(body.avisos).toEqual(['Equipo A juega a la misma hora que tiene que arbitrar: va a necesitar otra gente.']);
  });

  it('un jugador se anota solo, hasta que se llena, y se puede bajar', async () => {
    const p = await partido('C', 'D');
    await cuerpo(p, PRINCIPALES, [['A', PONE_A]]);
    for (const u of ['a1', 'a2', 'a3']) await contrato(u, 'A');
    const ruta = `/arbitros/designaciones/${(await designacion(p, 'A'))._id}/yo`;
    const rol = 'arbitro_linea';
    expect((await pedir('post', ruta, 'ana', { rol })).status).toBe(403);
    expect((await pedir('post', ruta, 'a1', { rol: 'arbitro' })).status).toBe(400);
    const r = await Promise.all(['a1', 'a2', 'a3'].map((u) => pedir('post', ruta, u, { rol })));
    expect(r.map((x) => x.status).sort()).toEqual([200, 200, 409]);
    expect(await M.Asignacion.countDocuments({ rol, partido: p._id })).toBe(2);
    const quien = (await M.Asignacion.findOne({ rol }).lean()).usuarioId;
    const { body } = await pedir('get', '/arbitros/mio', quien);
    expect(body.proximos).toMatchObject([{ puestos: [{ puesto: 'Juez de línea', equipo: 'Equipo A' }] }]);
    expect(body.delEquipo).toMatchObject([{ yo: rol, equipo: { nombre: 'Equipo A' } }]);
    expect((await pedir('post', ruta, quien, { rol })).status).toBe(409);
    expect((await pedir('delete', ruta, quien)).status).toBe(200);
    expect(await M.Asignacion.countDocuments({ rol })).toBe(1);
    await M.Partido.updateOne({ _id: p._id }, { estado: 'finalizado' });
    expect((await pedir('post', ruta, quien, { rol })).status).toBe(409);
  });

  it('si cambia la fecha o se borra el partido, el equipo se entera y no queda nada suelto', async () => {
    const p = await partido('C', 'D');
    await cuerpo(p, PRINCIPALES, [['A', PONE_A]]);
    await pedir('put', `/partidos/${p._id}`, 'jefa', { fecha: new Date(+p.fecha + 72 * HORA) });
    await hasta(() => M.Aviso.exists({ usuario: 'dtA', titulo: 'Cambió un partido que arbitra tu equipo' }));
    expect((await pedir('delete', `/partidos/${p._id}`, 'jefa')).status).toBe(200);
    expect(await M.Designacion.countDocuments()).toBe(0);
    expect(await M.Asignacion.countDocuments()).toBe(0);
  });
});

describe('sorteo', () => {
  const regla = (arbitraje) => pedir('put', `/fases/${fase._id}`, 'jefa', { configuracion: { arbitraje } });
  const sortear = (body = {}, quien = 'jefa') => pedir('post', '/asignaciones/designaciones/sorteo', quien, { fase: fase._id, ...body });
  const REGLA = { equipos: [{ puestos: PONE_A }, { puestos: PONE_B }], sortearConFixture: true };

  it('sale con el fixture y manda un solo aviso por equipo', async () => {
    expect((await regla(REGLA)).status).toBe(200);
    const { body } = await pedir('post', `/fases/${fase._id}/generar-fixture`, 'jefa');
    expect(body).toMatchObject({ cantidad: 10, arbitraje: { cubiertos: 10, sinCubrir: 0 } });
    const todas = await M.Designacion.find().populate('partido').lean();
    expect(todas).toHaveLength(20);
    for (const d of todas) expect([d.partido.equipoLocal, d.partido.equipoVisitante].map(String)).not.toContain(String(d.equipo));
    await hasta(async () => (await M.Aviso.countDocuments({ tipo: 'arbitraje-equipo' })) === 5);
  });

  it('sin la opción, el fixture no sortea; la regla que no entra se rechaza', async () => {
    await regla({ ...REGLA, sortearConFixture: false });
    await pedir('post', `/fases/${fase._id}/generar-fixture`, 'jefa');
    expect(await M.Designacion.countDocuments()).toBe(0);
    expect((await regla({ equipos: [{ puestos: PONE_A }, { puestos: PONE_A }] })).status).toBe(400);
  });

  it('rehacer no toca lo manual ni donde un equipo ya puso gente', async () => {
    const [manual, conGente, libre] = [await partido('C', 'D'), await partido('A', 'B', { fecha: new Date(Date.now() + 52 * HORA) }), await partido('C', 'E', { fecha: new Date(Date.now() + 56 * HORA) })];
    expect((await sortear()).status).toBe(400);
    await regla(REGLA);
    expect((await sortear({}, 'dtA')).status).toBe(403);
    await cuerpo(manual, [], [['A', PONE_A]]);
    expect((await sortear()).body).toEqual({ cubiertos: 2, sinCubrir: 0, sinCambios: 1, porDefinir: 0 });
    const d = await M.Designacion.findOne({ partido: conGente._id }).lean();
    const dt = `dt${Object.keys(equipos).find((e) => String(equipos[e]._id) === String(d.equipo))}`;
    await pedir('put', `/arbitros/designaciones/${d._id}/personas`, dt, { personas: [{ rol: 'arbitro_linea', usuarioId: dt }] });
    expect((await sortear()).body).toMatchObject({ cubiertos: 0, sinCambios: 3 });
    expect((await sortear({ rehacer: true })).body).toMatchObject({ cubiertos: 1, sinCambios: 2 });
    expect(await M.Designacion.exists({ _id: d._id })).toBeTruthy();
    expect(await M.Designacion.countDocuments({ partido: manual._id })).toBe(1);
    expect(await M.Designacion.countDocuments({ partido: libre._id })).toBe(2);
  });
});

describe('árbitros de la organización', () => {
  const ver = (quien = 'jefa') => pedir('get', `/arbitros/organizacion/${org._id}`, quien);
  const postular = (quien) => pedir('post', '/arbitros/postulaciones', quien, { organizacion: org._id });

  it('alguien se ofrece, no cuenta como staff hasta que lo aceptan, y después se lo puede elegir', async () => {
    expect((await postular('a4')).status).toBe(403);
    expect((await postular('jefa')).status).toBe(409);
    expect((await postular('nuevo')).status).toBe(200);
    expect((await postular('nuevo')).status).toBe(200);
    await hasta(() => M.Aviso.exists({ usuario: 'jefa', tipo: 'arbitro-postulado' }));
    expect((await ver('nuevo')).status).toBe(403);
    const { body } = await ver();
    expect(body).toMatchObject({ puedeSumar: true, personas: [], postulaciones: [{ nombre: 'NUEVO' }] });
    const responder = (acepta, quien = 'jefa') => pedir('post', `/arbitros/organizacion/${org._id}/postulaciones/${body.postulaciones[0].miembroId}`, quien, { acepta });
    expect((await responder(true, 'nuevo')).status).toBe(403);
    expect((await responder(true)).status).toBe(200);
    expect((await responder(true)).status).toBe(409);
    expect((await postular('nuevo')).status).toBe(409);
    await cuerpo(await partido('C', 'D'), [{ rol: 'arbitro', usuarioId: 'nuevo' }]);
    expect((await ver()).body).toMatchObject({ postulaciones: [], personas: [{ nombre: 'NUEVO', proximos: 1, dirigidos: 0 }] });
    expect((await pedir('get', '/arbitros/mio', 'nuevo')).body).toMatchObject({ proximos: [{ partido: { local: 'Equipo C' } }], organizaciones: [{ nombre: 'Asociación', estado: 'arbitro' }] });
  });

  it('retirarse o que lo rechacen no deja rastro', async () => {
    await postular('nuevo');
    await pedir('delete', `/arbitros/postulaciones/${org._id}`, 'nuevo');
    expect(await M.Miembro.countDocuments()).toBe(0);
    await postular('nuevo');
    const { body } = await ver();
    await pedir('post', `/arbitros/organizacion/${org._id}/postulaciones/${body.postulaciones[0].miembroId}`, 'jefa', { acepta: false });
    expect(await M.Miembro.countDocuments()).toBe(0);
    await hasta(() => M.Aviso.exists({ usuario: 'nuevo', tipo: 'arbitro-resuelto', app: 'manager' }));
    // Un miembro de verdad no se borra por ese camino.
    await M.Miembro.create({ organizacion: org._id, usuarioId: 'ana', rol: 'arbitro', creadoPor: 'jefa' });
    await pedir('delete', `/arbitros/postulaciones/${org._id}`, 'ana');
    expect(await M.Miembro.countDocuments()).toBe(1);
  });

  it('muestra qué falta cubrir en los próximos partidos, sin mandar emails', async () => {
    const p = await partido('C', 'D');
    await partido('A', 'B', { fechaConfirmada: false });
    await cuerpo(p, [{ rol: 'arbitro', usuarioId: 'ana' }], [['A', PONE_A]]);
    const { body } = await ver();
    expect(body).toMatchObject({ sinFecha: 1, hayMas: false, partidos: [{ local: 'Equipo C', personas: [{ puesto: 'Árbitro principal', nombre: 'ANA' }], equipos: [{ nombre: 'Equipo A', pide: 3, anotados: 0, principal: false }] }] });
    expect(JSON.stringify(body)).not.toContain('@');
  });
});
