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
let app, mongo, arg, cba, ajena, certamen, foam, cloth, t27, t27cloth, t25, fases, osos, marvin, partidosParaTrabajar;
const id = (d) => String(d?._id ?? d);
const DIA = 86400000;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const rutas = {
    Org: 'Organizacion', Miembro: 'Organizacion/MiembroOrganizacion', Afiliacion: 'Organizacion/Afiliacion', Certamen: 'Competencia/Certamen', Edicion: 'Competencia/Edicion',
    Anfitriona: 'Competencia/Anfitriona', Competencia: 'Competencia/Competencia', Temporada: 'Competencia/Temporada', Fase: 'Competencia/Fase', Equipo: 'Equipo/Equipo',
    PT: 'Equipo/ParticipacionTemporada', PF: 'Equipo/ParticipacionFase', EP: 'Equipo/EquipoPartido', Partido: 'Partido/Partido', Set: 'Partido/SetPartido', Sede: 'Sede/Sede',
    Asignacion: 'Partido/AsignacionPartido', Confirmacion: 'Partido/ConfirmacionResultado', Usuario: 'Usuario', Aviso: 'Notificacion',
  };
  for (const [k, v] of Object.entries(rutas)) M[k] = await cargar(`models/${v}.js`);
  app = express();
  app.use(express.json());
  app.use('/anfitrionas', await cargar('routes/Competencias/anfitrionas.js'));
  app.use('/certamenes', await cargar('routes/Competencias/certamenes.js'));
  app.use('/competencias', await cargar('routes/Competencias/competencias.js'));
  app.use('/temporadas', await cargar('routes/Competencias/temporadas.js'));
  app.use('/fases', await cargar('routes/Competencias/fases.js'));
  app.use('/partidos', await cargar('routes/partidos.js'));
  app.use('/asignaciones', await cargar('routes/Partido/asignacionesPartido.js'));
  app.use('/confirmaciones', await cargar('routes/Partido/confirmacionesResultado.js'));
  ({ partidosParaTrabajar } = await import('../../src/services/partidosAsignadosService.js'));
  await Promise.all(Object.values(M).map((m) => m.syncIndexes()));
  jest.spyOn(console, 'log').mockImplementation(() => {});
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

const pedir = (metodo, ruta, quien, body) => {
  const r = request(app)[metodo](ruta);
  if (quien) r.set('Authorization', quien);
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
const partido = (t, extra = {}) => M.Partido.create({
  competencia: t.competencia, temporada: t._id, fase: fases[id(t)], modalidad: 'Foam', categoria: 'Mixto', fecha: new Date(),
  equipoLocal: osos._id, equipoVisitante: marvin._id, creadoPor: 'jefa', ...extra,
});
const nombrar = (t, org = cba, quien = 'jefa') => pedir('post', '/anfitrionas', quien, { temporada: id(t), organizacion: id(org) });
const aceptada = async (t = t27) => {
  const { body } = await nombrar(t);
  expect((await pedir('post', `/anfitrionas/${body._id}/respuesta`, 'cordobes', { acepta: true })).body.estado).toBe('activa');
  return body._id;
};
const editar = (p, body, quien = 'cordobes') => pedir('put', `/partidos/${id(p)}`, quien, body);

beforeEach(async () => {
  await new Promise((ok) => { setTimeout(ok, 250); });
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  await M.Usuario.collection.insertMany(['jefa', 'cordobes', 'arbitra', 'extra'].map((u) => ({ _id: u, nombre: u, email: `${u}@x.com`, rol: 'lector' })));
  arg = await M.Org.create({ nombre: 'Argentina', creadoPor: 'jefa' });
  cba = await M.Org.create({ nombre: 'Córdoba', creadoPor: 'cordobes' });
  ajena = await M.Org.create({ nombre: 'Ajena', creadoPor: 'extra' });
  await M.Afiliacion.create({ organizacion: arg._id, afiliada: cba._id, estado: 'activa', iniciadaPor: 'afiliado', pedidaPor: 'cordobes', vence: new Date() });
  await M.Miembro.create({ organizacion: cba._id, usuarioId: 'arbitra', rol: 'arbitro', creadoPor: 'cordobes' });
  certamen = await M.Certamen.create({ nombre: 'Nacional', organizacion: arg._id, tipo: 'torneo', creadoPor: 'jefa' });
  const categoria = (modalidad) => M.Competencia.create({
    nombre: `Nacional ${modalidad}`, modalidad, categoria: 'Mixto', organizacion: arg._id, certamen: certamen._id, tipo: 'torneo', fechaInicio: new Date(), creadoPor: 'jefa',
  });
  foam = await categoria('Foam');
  cloth = await categoria('Cloth');
  const temporada = (c, nombre) => M.Temporada.create({ competencia: c._id, nombre, estado: 'en_curso', creadoPor: 'jefa' });
  t27 = await temporada(foam, '2027');
  t27cloth = await temporada(cloth, '2027');
  t25 = await temporada(foam, '2025');
  fases = {};
  for (const t of [t27, t27cloth, t25]) fases[id(t)] = (await M.Fase.create({ temporada: t._id, competencia: t.competencia, nombre: 'Grupos', tipo: 'liga', creadoPor: 'jefa' }))._id;
  osos = await M.Equipo.create({ nombre: 'Osos', creadoPor: 'dtOsos' });
  marvin = await M.Equipo.create({ nombre: 'Marvin', creadoPor: 'dtMarvin' });
});

describe('nombrar', () => {
  it('se nombra una vez, vale para todas las categorías y recién cuando acepta', async () => {
    const p = await partido(t27cloth);
    const pedido = await nombrar(t27);
    expect(pedido.body.estado).toBe('pendiente');
    await hasta(() => M.Aviso.exists({ tipo: 'anfitriona-pedida', usuario: 'cordobes' }));
    expect((await editar(p, { cancha: '1' })).status).toBe(403);
    expect((await pedir('get', `/anfitrionas?temporada=${id(t27)}`)).body).toEqual([]);

    const { pedidos } = (await pedir('get', `/anfitrionas/recibidas?organizacion=${id(cba)}`, 'cordobes')).body;
    expect(pedidos[0]).toMatchObject({ nombre: 'Nacional 2027', duenia: { nombre: 'Argentina' }, abierta: true });
    expect(pedidos[0].temporadas).toHaveLength(2);

    expect((await pedir('post', `/anfitrionas/${pedido.body._id}/respuesta`, 'jefa', { acepta: true })).status).toBe(403);
    expect((await pedir('post', `/anfitrionas/${pedido.body._id}/respuesta`, 'cordobes', { acepta: true })).status).toBe(200);
    expect((await pedir('post', `/anfitrionas/${pedido.body._id}/respuesta`, 'cordobes', { acepta: true })).status).toBe(409);
    expect((await editar(p, { cancha: '1' })).status).toBe(200);
    const publica = (await pedir('get', `/certamenes/${id(certamen)}`)).body;
    expect(publica.ediciones.map((e) => [e.nombre, e.anfitrionas.map((a) => a.nombre)]).sort()).toEqual([['2025', []], ['2027', ['Córdoba']]]);
    expect((await pedir('get', `/anfitrionas?temporada=${id(t27cloth)}`)).body.map((a) => a.nombre)).toEqual(['Córdoba']);
  });

  it('sólo la dueña, sólo a una afiliada y sin repetir', async () => {
    expect((await nombrar(t27, cba, 'cordobes')).status).toBe(403);
    expect((await nombrar(t27, ajena)).status).toBe(400);
    expect((await nombrar(t27, arg)).status).toBe(400);
    expect((await nombrar(t27)).status).toBe(201);
    expect((await nombrar(t27cloth)).status).toBe(409);
    const d = (await pedir('get', `/anfitrionas/nombradas?temporada=${id(t27cloth)}`, 'jefa')).body;
    expect(d.nombradas.map((n) => [n.organizacion.nombre, n.estado])).toEqual([['Córdoba', 'pendiente']]);
    expect(d.opciones).toEqual([]);
    expect((await pedir('get', `/anfitrionas/nombradas?temporada=${id(t27)}`, 'cordobes')).status).toBe(403);
    expect((await pedir('get', `/anfitrionas/recibidas?organizacion=${id(cba)}`, 'jefa')).body).toEqual({ pedidos: [], ediciones: [] });
  });
});

describe('operar', () => {
  it('maneja fecha, sede, resultado y sets, pero no equipos, fase ni borrado', async () => {
    await aceptada();
    const p = await partido(t27);
    const sede = await M.Sede.create({ nombre: 'Polideportivo', creadoPor: 'cordobes' });
    expect((await editar(p, { fecha: '2027-10-02T15:00:00Z', fechaConfirmada: true, sede: id(sede) })).body.ubicacion).toBe('Polideportivo');
    expect((await editar(p, { marcadorLocal: 3, marcadorVisitante: 1, estado: 'en_juego' })).status).toBe(200);
    for (const body of [{ fase: id(fases[id(t25)]) }, { nombrePartido: 'Final' }, { jornada: 'Fecha 2' }, { competencia: id(cloth) }, { fecha: '2027-10-02', etapa: 'final' }]) {
      expect((await editar(p, body)).status).toBe(403);
    }
    // El número de fecha lo pone la dueña.
    expect((await editar(p, { jornada: 'Fecha 2' }, 'jefa')).body.jornada).toBe('Fecha 2');
    expect((await pedir('delete', `/partidos/${id(p)}`, 'cordobes')).status).toBe(403);
    expect((await pedir('get', `/partidos/${id(p)}/mis-permisos`, 'cordobes')).body).toMatchObject({ canManage: false, canSetResultado: true, canManageLineup: true });
  });

  it('no toca otras ediciones, ni la competencia, ni la estructura', async () => {
    await aceptada();
    expect((await editar(await partido(t25), { cancha: '1' })).status).toBe(403);
    expect((await pedir('put', `/temporadas/${id(t27)}`, 'cordobes', { nombre: 'X' })).status).toBe(403);
    expect((await pedir('put', `/competencias/${id(foam)}`, 'cordobes', { nombre: 'X' })).status).toBe(403);
    expect((await pedir('put', `/fases/${id(fases[id(t27)])}`, 'cordobes', { nombre: 'X' })).status).toBe(403);
    expect((await pedir('post', '/partidos', 'cordobes', { competencia: id(foam), fase: id(fases[id(t27)]) })).status).toBe(403);
    expect((await pedir('post', '/temporadas', 'cordobes', { competencia: id(foam), nombre: '2028' })).status).toBe(403);
  });

  it('pone a su gente de árbitro, también puede hacerlo la dueña, y nadie se da permisos de más', async () => {
    const p = await partido(t27);
    const cuerpo = (quien, usuarioId = 'arbitra') => pedir('put', '/asignaciones/cuerpo', quien, { partidos: [id(p)], puestos: [{ rol: 'arbitro', usuarioId }] });
    expect((await cuerpo('cordobes')).status).toBe(403);
    await aceptada();
    expect((await cuerpo('cordobes')).status).toBe(200);
    expect((await cuerpo('jefa')).status).toBe(200);
    const asignar = (permisos) => pedir('post', '/asignaciones', 'cordobes', { usuarioId: 'cordobes', partido: id(p), rol: 'mesa', permisos });
    expect((await asignar(['match.*'])).status).toBe(403);
    const propia = await asignar(['match.video']);
    expect(propia.status).toBe(201);
    expect((await pedir('put', `/asignaciones/${propia.body._id}`, 'cordobes', { permisos: ['match.*'] })).status).toBe(403);
    expect((await pedir('get', `/asignaciones?fase=${id(fases[id(t25)])}`, 'cordobes')).status).toBe(403);
  });

  it('ve y resuelve los reclamos de su edición, y sus partidos en Overtime Partido', async () => {
    await aceptada();
    const [suyo, viejo] = [await partido(t27), await partido(t25)];
    for (const p of [suyo, viejo]) {
      await editar(p, { marcadorLocal: 3, marcadorVisitante: 1, estado: 'finalizado' }, 'jefa');
      await hasta(() => M.Confirmacion.exists({ partido: p._id }));
      const c = await M.Confirmacion.findOne({ partido: p._id });
      expect((await pedir('post', `/confirmaciones/${id(p)}/respuesta`, 'dtOsos', {
        equipo: id(osos), respuesta: 'reclamado', motivo: 'Fue 4', marcadorLocal: c.marcadorLocal, marcadorVisitante: c.marcadorVisitante,
      })).status).toBe(200);
    }
    const reclamos = async (org, quien) => (await pedir('get', `/confirmaciones/reclamos?organizacion=${id(org)}`, quien)).body.map((r) => r.partido);
    expect(await reclamos(cba, 'cordobes')).toEqual([id(suyo)]);
    expect(await reclamos(cba, 'arbitra')).toEqual([]);
    expect(await reclamos(arg, 'jefa')).toHaveLength(2);
    expect((await pedir('post', `/confirmaciones/${id(viejo)}/resolucion`, 'cordobes', { accion: 'mantenido' })).status).toBe(403);
    expect((await pedir('post', `/confirmaciones/${id(suyo)}/resolucion`, 'cordobes', { accion: 'mantenido' })).status).toBe(200);

    const lista = await partidosParaTrabajar({ uid: 'cordobes', rol: 'lector' });
    expect(lista.map((p) => id(p))).toEqual([id(suyo)]);
    expect(lista[0].misPermisos).toContain('match.agenda');
    expect(lista[0].misPermisos).not.toContain('match.*');
  });
});

describe('hasta cuándo', () => {
  it('termina sola al finalizar o a los 15 días, y queda como historial', async () => {
    await aceptada();
    const p = await partido(t27);
    await M.Temporada.updateOne({ _id: t27._id }, { fechaFin: new Date(Date.now() - 10 * DIA) });
    expect((await editar(p, { cancha: '1' })).status).toBe(200);
    await M.Temporada.updateOne({ _id: t27._id }, { fechaFin: new Date(Date.now() - 16 * DIA) });
    expect((await editar(p, { cancha: '2' })).status).toBe(403);
    await M.Temporada.updateOne({ _id: t27._id }, { fechaFin: null, estado: 'finalizada' });
    expect((await editar(p, { cancha: '2' })).status).toBe(403);
    // La otra categoría sigue abierta.
    expect((await editar(await partido(t27cloth), { cancha: '2' })).status).toBe(200);
    expect((await pedir('get', `/anfitrionas?temporada=${id(t27)}`)).body).toHaveLength(1);
  });

  it('la saca la dueña o se baja sola; cortar la afiliación no la saca', async () => {
    const a = await aceptada();
    const p = await partido(t27);
    await M.Afiliacion.updateMany({}, { estado: 'cortada', vigente: false });
    expect((await editar(p, { cancha: '1' })).status).toBe(200);
    expect((await pedir('post', `/anfitrionas/${a}/fin`, 'extra')).status).toBe(403);
    expect((await pedir('post', `/anfitrionas/${a}/fin`, 'jefa')).body.estado).toBe('terminada');
    expect((await editar(p, { cancha: '2' })).status).toBe(403);
    expect((await pedir('get', `/anfitrionas?temporada=${id(t27)}`)).body).toEqual([]);
  });

  it('al renombrar la edición de a una categoría no se pierde la anfitriona', async () => {
    await aceptada();
    for (const t of [t27, t27cloth]) {
      expect((await pedir('put', `/temporadas/${id(t)}`, 'jefa', { nombre: 'Córdoba 2027' })).status).toBe(200);
      expect((await editar(await partido(t), { cancha: '1' })).status).toBe(200);
    }
    const { ediciones } = (await pedir('get', `/anfitrionas/recibidas?organizacion=${id(cba)}`, 'cordobes')).body;
    expect(ediciones.map((e) => e.nombre)).toEqual(['Nacional Córdoba 2027']);
  });
});
