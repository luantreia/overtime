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
let app, mongo, org, sede, foam, cloth, equipos;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const rutas = {
    Org: 'Organizacion', Competencia: 'Competencia/Competencia', Temporada: 'Competencia/Temporada', Fase: 'Competencia/Fase', Equipo: 'Equipo/Equipo', EP: 'Equipo/EquipoPartido',
    PT: 'Equipo/ParticipacionTemporada', PF: 'Equipo/ParticipacionFase', Partido: 'Partido/Partido', Asignacion: 'Partido/AsignacionPartido', Designacion: 'Partido/DesignacionArbitral',
    Usuario: 'Usuario', Miembro: 'Organizacion/MiembroOrganizacion', Aviso: 'Notificacion', Actividad: 'Actividad/Actividad', Semanal: 'Actividad/ActividadRecurrente', Sede: 'Sede/Sede', Convocatoria: 'Equipo/Convocatoria',
  };
  for (const [k, v] of Object.entries(rutas)) M[k] = await cargar(`models/${v}.js`);
  app = express();
  app.use(express.json());
  app.use('/jornadas', await cargar('routes/Actividad/jornadas.js'));
  app.use('/asignaciones', await cargar('routes/Partido/asignacionesPartido.js'));
  jest.spyOn(console, 'log').mockImplementation(() => {});
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

const pedir = async (metodo, ruta, body, quien = 'jefa') => {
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
const MIN = 60000;
const INICIO = new Date(Math.ceil(Date.now() / 86400000) * 86400000 + 5 * 86400000 + 13 * 3600000); // dentro de unos días, 10:00 en Argentina
const a = (min) => new Date(+INICIO + min * MIN).toISOString();

async function liga(modalidad, admin = 'jefa') {
  const c = await M.Competencia.create({ nombre: `Liga ${modalidad}`, organizacion: org._id, modalidad, categoria: 'Masculino', tipo: 'liga', fechaInicio: new Date(), creadoPor: admin, administradores: [admin] });
  const t = await M.Temporada.create({ nombre: '2027', competencia: c._id, fechaInicio: new Date(), creadoPor: admin });
  const f = await M.Fase.create({ nombre: 'Regular', temporada: t._id, tipo: 'liga', orden: 1, creadoPor: admin, administradores: [admin] });
  return { c, t, f };
}
const partido = (l, local, visitante, extra = {}) => M.Partido.create({
  competencia: l.c._id, temporada: l.t._id, fase: l.f._id, modalidad: l.c.modalidad, categoria: 'Masculino', fecha: new Date(), fechaConfirmada: false,
  equipoLocal: equipos[local]._id, equipoVisitante: equipos[visitante]._id, creadoPor: 'jefa', ...extra,
});
const nueva = async (extra = {}) => (await pedir('post', '/jornadas', { organizacion: String(org._id), nombre: 'Fecha 1', fechaInicio: a(0), lugares: [{ sede: String(sede._id), canchas: ['Cancha 1', 'Cancha 2'] }], minutosPorPartido: 40, ...extra })).body._id;
const programar = (j, filas, revision = 0, quien = 'jefa') => pedir('put', `/jornadas/${j}/programa`, { revision, partidos: filas.map(([p, min, cancha = 'Cancha 1', lugar = 0]) => ({ partido: String(p._id), fecha: a(min), cancha, lugar })) }, quien);
const leer = (p) => M.Partido.findById(p._id).lean();

beforeEach(async () => {
  await new Promise((ok) => { setTimeout(ok, 200); });
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  await M.Usuario.collection.insertMany(['jefa', 'delFoam', 'ana', 'dtA', 'dtB', 'dtC', 'dtD', 'dtE'].map((u) => ({ _id: u, nombre: u, email: `${u}@x.com`, rol: 'lector' })));
  org = await M.Org.create({ nombre: 'Asociación', creadoPor: 'jefa', administradores: ['jefa'] });
  sede = await M.Sede.create({ nombre: 'Polideportivo', canchas: ['Cancha 1', 'Cancha 2', 'Cancha 3'], creadoPor: 'jefa' });
  equipos = {};
  for (const e of 'ABCDE') equipos[e] = await M.Equipo.create({ nombre: `Equipo ${e}`, creadoPor: `dt${e}` });
  foam = await liga('Foam', 'delFoam');
  cloth = await liga('Cloth');
});

describe('jornadas', () => {
  it('junta partidos de dos ligas y uno que quedó pendiente, con hora, sede y cancha', async () => {
    const [f1, c1] = [await partido(foam, 'A', 'B'), await partido(cloth, 'C', 'D')];
    const viejo = await partido(foam, 'C', 'D', { fechaConfirmada: true, fecha: new Date(Date.now() - 7 * 86400000) });
    await partido(foam, 'A', 'C', { estado: 'finalizado', fechaConfirmada: true });
    const lista = (await pedir('get', `/jornadas?organizacion=${org._id}`)).body;
    expect([lista.sinFecha, lista.atrasados]).toEqual([2, 1]);

    const j = await nueva();
    const antes = (await pedir('get', `/jornadas/${j}`)).body;
    expect(antes.porJugar.map((p) => p.motivo).sort()).toEqual(['no_jugado', 'sin_fecha', 'sin_fecha']);

    const r = await programar(j, [[viejo, 0], [f1, 40], [c1, 40, 'Cancha 2']]);
    expect(r.status).toBe(200);
    expect(r.body.programa.map((p) => [p.competencia.modalidad, p.local.nombre, p.cancha])).toEqual([['Foam', 'Equipo C', 'Cancha 1'], ['Foam', 'Equipo A', 'Cancha 1'], ['Cloth', 'Equipo C', 'Cancha 2']]);
    expect(r.body.porJugar).toHaveLength(0);
    expect(+new Date(r.body.jornada.fechaFin)).toBe(+INICIO + 80 * MIN);
    expect(await leer(c1)).toMatchObject({ fechaConfirmada: true, ubicacion: 'Polideportivo', cancha: 'Cancha 2' });

    // Sacarlo lo devuelve a los que no tienen fecha.
    const sin = await programar(j, [[viejo, 0], [f1, 40]], r.body.jornada.revision);
    expect(sin.body.porJugar.map((p) => p._id)).toEqual([String(c1._id)]);
    expect(await leer(c1)).toMatchObject({ fechaConfirmada: false, actividad: null, sede: null });
  });

  it('postergar la jornada mueve todos sus partidos; con partidos jugados, no', async () => {
    const [p1, p2] = [await partido(foam, 'A', 'B'), await partido(cloth, 'C', 'D')];
    const j = await nueva();
    await programar(j, [[p1, 0], [p2, 40, 'Cancha 2']]);
    const semana = 7 * 1440;
    const r = await pedir('put', `/jornadas/${j}`, { fechaInicio: a(semana), lugares: [{ sede: String(sede._id), canchas: ['Cancha 3'], desde: 0 }] });
    expect(r.status).toBe(200);
    expect(r.body.programa.map((p) => [p.fecha, p.cancha])).toEqual([[a(semana), 'Cancha 3'], [a(semana + 40), null]]);
    await M.Partido.updateOne({ _id: p1._id }, { $set: { estado: 'finalizado' } });
    expect((await pedir('put', `/jornadas/${j}`, { fechaInicio: a(0) })).status).toBe(409);
    expect((await pedir('delete', `/jornadas/${j}`)).status).toBe(409);
    const revision = r.body.jornada.revision;
    // Guardar sin el jugado no lo saca de la jornada, y no se le puede cambiar la hora.
    expect((await programar(j, [], revision)).body.programa.map((p) => p._id)).toEqual([String(p1._id)]);
    expect((await programar(j, [[p1, 80]], revision + 1)).status).toBe(409);
  });

  it('no deja pisar el trabajo de otra persona ni programar ligas ajenas', async () => {
    const [f1, c1] = [await partido(foam, 'A', 'B'), await partido(cloth, 'C', 'D')];
    const j = await nueva();
    expect((await programar(j, [[c1, 0]])).status).toBe(200);
    expect((await programar(j, [[f1, 0]], 0)).status).toBe(409);
    expect((await pedir('get', `/jornadas/${j}`, null, 'ana')).status).toBe(403);
    // Quien maneja sólo Foam suma lo suyo y no mueve lo de Cloth.
    const suyo = await programar(j, [[f1, 40]], 1, 'delFoam');
    expect(suyo.status).toBe(200);
    expect(suyo.body.programa.map((p) => p.propio)).toEqual([false, true]);
    expect((await programar(j, [[f1, 40], [c1, 80]], 2, 'delFoam')).status).toBe(403);
    expect((await programar(j, [[f1, 3000]], 2)).status).toBe(400);
    expect((await programar(j, [[f1, 0, 'Cancha 9']], 2)).status).toBe(400);
  });

  it('manda un solo aviso por equipo y por árbitro, y después sólo a quienes les cambió algo', async () => {
    const [p1, p2] = [await partido(foam, 'A', 'B'), await partido(cloth, 'A', 'C')];
    const j = await nueva();
    await M.Asignacion.create([p1, p2].map((p) => ({ usuarioId: 'ana', rol: 'arbitro', partido: p._id, creadoPor: 'jefa', hasta: new Date(Date.now() + 86400000) })));
    const r = await programar(j, [[p1, 0], [p2, 40]]);
    expect(r.body.jornada.sinAvisar).toBe(2);
    await new Promise((ok) => { setTimeout(ok, 300); });
    expect(await M.Aviso.countDocuments({})).toBe(0);
    expect((await M.Asignacion.findOne({ partido: p1._id }).lean()).hasta > INICIO).toBe(true);

    expect((await pedir('post', `/jornadas/${j}/avisar`)).body).toEqual({ equipos: 3, arbitros: 1 });
    await hasta(async () => (await M.Aviso.countDocuments({})) === 4);
    const deA = await M.Aviso.findOne({ usuario: 'dtA' }).lean();
    expect(deA.titulo).toMatch(/^Tu equipo juega 2 partidos el /);
    expect(deA.mensaje).toContain('10:00 contra Equipo B (Foam Masculino, Cancha 1); 10:40 contra Equipo C (Cloth Masculino, Cancha 1)');
    expect((await M.Aviso.findOne({ usuario: 'ana' }).lean()).mensaje).toContain('10:40 Equipo A vs Equipo C');

    await programar(j, [[p1, 0]], 1);
    expect((await pedir('post', `/jornadas/${j}/avisar`)).body).toEqual({ equipos: 2, arbitros: 1 });
    expect((await hasta(() => M.Aviso.findOne({ usuario: 'dtC', titulo: 'Cambió la jornada' }).lean())).mensaje).toContain('Sin fecha por ahora: Equipo A vs Equipo C');
    expect((await pedir('post', `/jornadas/${j}/avisar`)).body).toEqual({ equipos: 0, arbitros: 0 });
  });

  it('suspender un partido de una jornada ya avisada queda como cambio a avisar', async () => {
    const [p1, p2] = [await partido(foam, 'A', 'B'), await partido(cloth, 'C', 'D')];
    const j = await nueva();
    await M.Asignacion.create({ usuarioId: 'ana', rol: 'arbitro', partido: p1._id, creadoPor: 'jefa' });
    await programar(j, [[p1, 0], [p2, 40]]);
    await pedir('post', `/jornadas/${j}/avisar`);
    await hasta(async () => (await M.Aviso.countDocuments({})) === 5);
    await M.Aviso.deleteMany({});
    const doc = await M.Partido.findById(p1._id);
    await doc.set({ estado: 'suspendido' }).save();
    expect((await pedir('get', `/jornadas/${j}`)).body.jornada.sinAvisar).toBe(1);
    expect((await pedir('post', `/jornadas/${j}/avisar`)).body).toEqual({ equipos: 2, arbitros: 1 });
    expect((await hasta(() => M.Aviso.findOne({ usuario: 'ana' }).lean())).mensaje).toContain('No se juega: Equipo A vs Equipo B.');
    expect((await pedir('get', `/jornadas/${j}`)).body.jornada.sinAvisar).toBe(0);
    await new Promise((ok) => { setTimeout(ok, 200); });
    expect(await M.Aviso.countDocuments({})).toBe(3);
  });

  it('suspender la jornada frena lo que falta, avisa una vez y se puede reanudar', async () => {
    const [p1, p2, ajeno] = [await partido(foam, 'A', 'B'), await partido(cloth, 'C', 'D'), await partido(cloth, 'A', 'E')];
    const j = await nueva();
    await M.Asignacion.create({ usuarioId: 'ana', rol: 'arbitro', partido: p2._id, creadoPor: 'jefa' });
    await programar(j, [[p1, 0], [p2, 40], [ajeno, 80]]);
    await pedir('post', `/jornadas/${j}/avisar`);
    await hasta(async () => (await M.Aviso.countDocuments({})) === 6);
    await M.Aviso.deleteMany({});
    await M.Partido.updateOne({ _id: p1._id }, { estado: 'finalizado', marcadorLocal: 3, marcadorVisitante: 1 });

    // Quien sólo maneja Foam no toca lo de Cloth.
    expect((await pedir('post', `/jornadas/${j}/suspender`, {}, 'delFoam')).status).toBeGreaterThanOrEqual(400);
    expect((await pedir('post', `/jornadas/${j}/suspender`)).body).toEqual({ partidos: 2, equipos: 4, arbitros: 1 });
    expect([(await leer(p1)).estado, (await leer(p2)).estado, (await leer(ajeno)).estado]).toEqual(['finalizado', 'suspendido', 'suspendido']);
    expect((await hasta(() => M.Aviso.findOne({ usuario: 'ana' }).lean())).mensaje).toContain('No se juega: Equipo C vs Equipo D.');
    await hasta(async () => (await M.Aviso.countDocuments({})) === 5);
    const d = (await pedir('get', `/jornadas/${j}`)).body;
    expect(d.programa.find((p) => p._id === String(p1._id)).marcador).toEqual([3, 1]);
    expect(d.jornada.sinAvisar).toBe(0);
    const enLista = async () => (await pedir('get', `/jornadas?organizacion=${org._id}`)).body.jornadas[0];
    expect(await enLista()).toMatchObject({ partidos: 3, enPie: 1, sinAvisar: 0 });
    expect((await pedir('post', `/jornadas/${j}/suspender`)).status).toBe(409);

    expect((await pedir('post', `/jornadas/${j}/suspender`, { reanudar: true })).body).toEqual({ partidos: 2, equipos: 0, arbitros: 0 });
    expect((await leer(p2)).estado).toBe('programado');
    expect((await pedir('get', `/jornadas/${j}`)).body.jornada.sinAvisar).toBe(2);
    expect(await enLista()).toMatchObject({ enPie: 3, sinAvisar: 2 });
  });

  it('suspender un partido suelto avisa a los equipos y a quien arbitra', async () => {
    const p = await partido(foam, 'A', 'B', { fechaConfirmada: true, fecha: INICIO });
    await M.Asignacion.create({ usuarioId: 'ana', rol: 'arbitro', partido: p._id, creadoPor: 'jefa' });
    const doc = await M.Partido.findById(p._id);
    await doc.set({ estado: 'suspendido' }).save();
    await hasta(async () => (await M.Aviso.countDocuments({})) === 3);
    expect((await M.Aviso.find({ titulo: 'Se suspendió un partido' }).distinct('usuario')).sort()).toEqual(['ana', 'dtA', 'dtB']);
  });

  it('sortea equipos árbitros sólo en sus partidos, y pueden arbitrar en el turno siguiente al que juegan', async () => {
    const equiposRegla = [{ puestos: [{ rol: 'arbitro_linea', cantidad: 2 }] }];
    await M.Fase.updateOne({ _id: foam.f._id }, { $set: { 'configuracion.arbitraje': { equipos: equiposRegla, sortearConFixture: false } } });
    for (const e of 'ABC') {
      const pt = await M.PT.create({ equipo: equipos[e]._id, temporada: foam.t._id, creadoPor: 'jefa' });
      await M.PF.create({ participacionTemporada: pt._id, fase: foam.f._id });
    }
    const [p1, p2, afuera] = [await partido(foam, 'A', 'B'), await partido(foam, 'B', 'C'), await partido(foam, 'A', 'C')];
    const suelto = await partido(cloth, 'D', 'E');
    const j = await nueva();
    await programar(j, [[p1, 0], [p2, 40], [suelto, 80]]);
    expect((await pedir('post', `/jornadas/${j}/arbitros`, {})).body).toMatchObject({ cubiertos: 2, sinCubrir: 0, sinRegla: 1 });
    expect(String((await M.Designacion.findOne({ partido: p1._id }).lean()).equipo)).toBe(String(equipos.C._id));
    expect(await M.Designacion.exists({ partido: afuera._id })).toBeNull();
  });

  it('en dos sedes: nadie arbitra dos partidos a la vez; viajar, o que un equipo se divida, se puede con aviso', async () => {
    const moran = await M.Sede.create({ nombre: 'Morán', canchas: ['Única'], creadoPor: 'jefa' });
    const [l1, l2, l3] = [await partido(foam, 'A', 'B'), await partido(cloth, 'A', 'B'), await partido(foam, 'B', 'E')];
    const m1 = await partido(foam, 'C', 'D');
    const lugares = [{ sede: String(sede._id), canchas: ['Cancha 1', 'Cancha 2'] }, { sede: String(moran._id), canchas: ['Única'] }];
    const j = await nueva({ lugares });
    expect((await programar(j, [[l1, 0], [l2, 40], [l3, 40, 'Cancha 2'], [m1, 40, 'Única', 1]])).status).toBe(200);
    expect(await leer(m1)).toMatchObject({ ubicacion: 'Morán', cancha: 'Única' });
    expect(await M.Actividad.findById(j).lean()).toMatchObject({ sede: null, ubicacion: 'Polideportivo y Morán' });

    const poner = (ps, extra = {}) => pedir('put', `/jornadas/${j}/persona`, { usuarioId: 'ana', rol: 'arbitro', partidos: ps.map((p) => String(p._id)), ...extra });
    expect((await poner([l1])).status).toBe(403); // todavía no es del staff
    await M.Miembro.create({ organizacion: org._id, usuarioId: 'ana', rol: 'arbitro', estado: 'activo', creadoPor: 'jefa' });
    // Dos seguidos en la misma sede, sí. A la misma hora no, sea en otra cancha o en la otra sede.
    expect((await poner([l1, l2])).status).toBe(200);
    expect((await poner([l1, l2, l3])).body.error).toMatch(/ana no puede arbitrar .*se pisa con/);
    expect((await poner([l2, m1])).body.error).toMatch(/se pisa con/);
    expect((await poner([l1], { usuarioId: 'jefa' })).body.error).toMatch(/ya está cubierto/);
    // Si no se pisan puede ir a las dos sedes.
    expect((await poner([l1, m1])).status).toBe(200);
    expect(await M.Asignacion.countDocuments({ usuarioId: 'ana' })).toBe(2);
    const conAna = await pedir('put', '/asignaciones/cuerpo', { partidos: [String(m1._id)], puestos: [{ rol: 'arbitro', usuarioId: 'ana' }] });
    expect(conAna.body.avisos).toEqual([expect.stringMatching(/^ana tiene menos de una hora para llegar de una sede a la otra/)]);

    const designar = (p, e) => pedir('put', '/asignaciones/cuerpo', { partidos: [String(p._id)], puestos: [], equipos: [{ equipo: String(equipos[e]._id), puestos: [{ rol: 'mesa', cantidad: 1 }] }] });
    expect((await designar(l1, 'C')).body.avisos).toContain('Equipo C tiene menos de una hora para llegar de la sede donde juega a la que arbitra.');
    expect((await designar(l1, 'E')).body.avisos).toEqual(expect.not.arrayContaining([expect.stringContaining('Equipo E')]));
    expect((await designar(l2, 'E')).body.avisos).toContain('Equipo E juega a la misma hora que tiene que arbitrar: va a necesitar otra gente.');
    await M.Partido.updateOne({ _id: l3._id }, { $set: { categoria: 'Femenino' } });
    expect((await designar(l2, 'E')).body.avisos).toContain('Equipo E juega con otra categoría a la misma hora que tiene que arbitrar.');
    // Un equipo puede arbitrar en las dos sedes a la vez.
    expect((await designar(m1, 'E')).status).toBe(200);

    // Quitar una sede con partidos no; cambiarla por otra los lleva.
    expect((await pedir('put', `/jornadas/${j}`, { lugares: [{ ...lugares[0], desde: 0 }] })).status).toBe(409);
    const otra = await M.Sede.create({ nombre: 'Lamadrid', canchas: ['Techada'], creadoPor: 'jefa' });
    expect((await pedir('put', `/jornadas/${j}`, { lugares: [{ ...lugares[0], desde: 0 }, { sede: String(otra._id), canchas: ['Techada'], desde: 1 }] })).status).toBe(200);
    expect(await leer(m1)).toMatchObject({ ubicacion: 'Lamadrid', cancha: 'Techada' });
  });

  it('eliminarla devuelve los partidos a pendientes, y muestra lo que choca ese día', async () => {
    const [p1, otro] = [await partido(foam, 'A', 'B'), await partido(cloth, 'D', 'E', { fechaConfirmada: true, fecha: INICIO, sede: sede._id, cancha: 'Cancha 1' })];
    const j = await nueva();
    const r = await programar(j, [[p1, 0]]);
    expect(r.body.ocupado.map((p) => p._id)).toEqual([String(otro._id)]);
    expect(r.body.porJugar[0].motivo).toBe('con_fecha');
    expect((await pedir('delete', `/jornadas/${j}`)).status).toBe(200);
    expect(await leer(p1)).toMatchObject({ actividad: null, fechaConfirmada: false });
    expect((await pedir('get', `/jornadas/${j}`)).status).toBe(404);
  });

  it('dice qué actividades ocupan la sede, sin nombrar las ocultas de otros', async () => {
    const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
    const [hoy, ayer] = [INICIO.getUTCDay(), (INICIO.getUTCDay() + 6) % 7].map((d) => DIAS[d]);
    const dia = INICIO.toISOString().slice(0, 10); // las 10 en Argentina: el mismo día en UTC
    const otraOrg = new mongoose.Types.ObjectId();
    const semanal = (nombre, extra = {}) => M.Semanal.create({ nombre, tipo: 'lod', sede: sede._id, organizacion: otraOrg, diaSemana: hoy, horaInicio: '19:30', horaFin: '21:30', creadoPor: 'x', ...extra });
    const suelta = (nombre, extra = {}) => M.Actividad.create({ nombre, tipo: 'taller', sede: sede._id, organizacion: otraOrg, fechaInicio: a(60), fechaFin: a(120), creadoPor: 'x', ...extra });
    const lod = await semanal('LoD');
    await Promise.all([
      semanal('Trasnoche', { diaSemana: ayer, horaInicio: '23:00', horaFin: '00:30' }),
      semanal('Pausada', { activa: false }), semanal('Ese día no', { excepciones: [dia] }), semanal('Terminó', { hasta: '2020-01-01' }),
      semanal('De un equipo', { equipo: equipos.A._id }), semanal('En otra sede', { sede: new mongoose.Types.ObjectId() }),
      suelta('Secreta', { visibilidadPublica: false }), suelta('Propia oculta', { visibilidadPublica: false, organizacion: org._id, fechaInicio: a(180), fechaFin: a(240) }),
      suelta('LoD de esa semana', { origenRecurrente: lod._id }), suelta('Otro mes', { fechaInicio: a(50000), fechaFin: a(50060) }),
    ]);
    const { body } = await pedir('get', `/jornadas/${await nueva()}`);
    expect(body.actividades).toEqual([
      ['Trasnoche', -660, -570], [null, 60, 120], ['Propia oculta', 180, 240], ['LoD', 570, 690],
    ].map(([nombre, de, hasta]) => ({ nombre, sede: String(sede._id), fechaInicio: a(de), fechaFin: a(hasta) })));
  });
});
