import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, res, next) => {
    const [uid, rol] = (req.headers.authorization ?? '').split(':');
    if (!uid) return res.status(401).json({});
    req.user = { uid, rol: rol || 'lector' };
    return next();
  },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const M = {};
let app, mongo, org, liga, vieja, equipos;

const pedir = (metodo, ruta, body, user = 'jefa') => {
  const r = request(app)[metodo](ruta).set('Authorization', user);
  return body ? r.send(body) : r;
};
const alta = (body, user) => pedir('post', '/competencias/alta-guiada', body, user);
const contar = async () => Object.fromEntries(await Promise.all(
  ['Competencia', 'Temporada', 'Fase', 'PT', 'PF', 'Partido', 'EP', 'Solicitud'].map(async (m) => [m, await M[m].countDocuments()])));
const hasta = async (fn) => {
  for (let i = 0; i < 50; i++) { const v = await fn(); if (v) return v; await new Promise((r) => { setTimeout(r, 40); }); }
  return fn();
};
const ids = (desde, hastaN) => equipos.slice(desde, hastaN).map((e) => String(e._id));
const temporada = { nombre: '2027', fechaInicio: '2027-03-07' };

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  M.Org = await cargar('models/Organizacion.js');
  M.Competencia = await cargar('models/Competencia/Competencia.js');
  M.Temporada = await cargar('models/Competencia/Temporada.js');
  M.Fase = await cargar('models/Competencia/Fase.js');
  M.Equipo = await cargar('models/Equipo/Equipo.js');
  M.PT = await cargar('models/Equipo/ParticipacionTemporada.js');
  M.PF = await cargar('models/Equipo/ParticipacionFase.js');
  M.Partido = await cargar('models/Partido/Partido.js');
  M.EP = await cargar('models/Equipo/EquipoPartido.js');
  M.EC = await cargar('models/Equipo/EquipoCompetencia.js');
  M.Solicitud = await cargar('models/SolicitudEdicion.js');
  M.Aviso = await cargar('models/Notificacion.js');
  app = express();
  app.use(express.json());
  app.use('/competencias', await cargar('routes/Competencias/competencias.js'));
  app.use('/inscripciones', await cargar('routes/Equipos/participacionTemporada.js'));
  app.use('/fases', await cargar('routes/Competencias/fases.js'));
  app.use('/solicitudes', await cargar('routes/solicitudEdicion.js'));
  await Promise.all(Object.values(M).map((m) => m.createCollection()));
  await Promise.all(Object.values(M).map((m) => m.syncIndexes()));
  jest.spyOn(console, 'log').mockImplementation(() => {});
}, 120000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

// Una liga con la forma real de Buenos Aires: Apertura A/B → promoción → Clausura → promoción → final.
beforeEach(async () => {
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  org = await M.Org.create({ nombre: 'Asociación', creadoPor: 'jefa', administradores: ['jefa', 'socia'] });
  equipos = await M.Equipo.create(Array.from({ length: 8 }, (_, i) => ({
    nombre: `Equipo ${i + 1}`, creadoPor: `dt${i + 1}`, verificado: i !== 7,
  })));
  liga = await M.Competencia.create({
    nombre: 'Liga Foam Mixto', organizacion: org._id, modalidad: 'Foam', categoria: 'Mixto', tipo: 'liga',
    fechaInicio: new Date('2024-01-01'), creadoPor: 'jefa', administradores: ['jefa'],
  });
  vieja = await M.Temporada.create({ competencia: liga._id, nombre: '2026', fechaInicio: new Date('2026-03-01'), creadoPor: 'jefa' });
  const fase = (nombre, tipo, orden, extra = {}) => M.Fase.create({ temporada: vieja._id, nombre, tipo, orden, creadoPor: 'jefa', estado: 'finalizada', ...extra });
  const superfinal = await fase('Superfinal', 'playoff', 4);
  await fase('Apertura', 'liga', 0, { configuracion: { puntuacion: { victoria: 2 }, criteriosDesempate: ['PUNTOS'] } });
  await fase('Promoción 1', 'promocion', 1);
  const clausura = await fase('Clausura', 'liga', 2, { configuracion: { progresion: { clasificanDirecto: 2, destinoGanadores: superfinal._id } } });
  const promo = await fase('Promoción 2', 'promocion', 3, { faseOrigenA: clausura._id });
  const pts = await M.PT.create(equipos.slice(0, 4).map((e) => ({ equipo: e._id, temporada: vieja._id, creadoPor: 'jefa' })));
  await M.PF.create(pts.map((pt, i) => ({ participacionTemporada: pt._id, fase: clausura._id, division: i < 2 ? 'A' : 'B' })));
  // En la promoción, el 3 (B) le ganó al 2 (A).
  await M.Partido.collection.insertOne({ fase: promo._id, estado: 'finalizado', equipoLocal: equipos[1]._id, equipoVisitante: equipos[2]._id, marcadorLocal: 1, marcadorVisitante: 3 });
});

describe('datos para repetir una temporada', () => {
  it('trae el formato, los equipos y la división que les toca después de la promoción', async () => {
    const { body, status } = await pedir('get', `/competencias/${liga._id}/alta-guiada`);
    expect(status).toBe(200);
    expect(body.anterior.nombre).toBe('2026');
    expect(body.anterior.fases.map((f) => f.nombre)).toEqual(['Apertura', 'Promoción 1', 'Clausura', 'Promoción 2', 'Superfinal']);
    expect(body.anterior.preguntaClasificados).toBe(false);
    expect(body.anterior.equipos.map((e) => [e.zona, e.cambio])).toEqual([['A', null], ['B', 'desciende'], ['A', 'asciende'], ['B', null]]);
    expect(JSON.stringify(body)).not.toMatch(/administradores|email/);
  });

  it('quien no gestiona la liga no la ve', async () => {
    expect((await pedir('get', `/competencias/${liga._id}/alta-guiada`, null, 'ajeno')).status).toBe(403);
  });
});

describe('repetir la temporada', () => {
  const repetir = (extra = {}) => ({ competenciaId: String(liga._id), copiarDe: String(vieja._id), temporada, equipos: [], ...extra });
  const conocidos = () => ids(0, 4).map((equipo, i) => ({ equipo, zona: i < 2 ? 'A' : 'B' }));

  it('copia las fases con sus enlaces, inscribe a los conocidos y arma los partidos sin fecha confirmada', async () => {
    const r = await alta(repetir({ equipos: conocidos(), generarFixture: true }));
    expect(r.body).toMatchObject({ inscriptos: 4, invitados: 0, partidos: 2 });
    expect(r.status).toBe(201);

    const fases = await M.Fase.find({ temporada: r.body.temporadaId }).sort('orden').lean();
    expect(fases.map((f) => [f.nombre, f.estado])).toEqual(
      ['Apertura', 'Promoción 1', 'Clausura', 'Promoción 2', 'Superfinal'].map((n) => [n, 'programada']));
    expect(fases[0].configuracion.puntuacion.victoria).toBe(2);
    expect(String(fases[2].configuracion.progresion.destinoGanadores)).toBe(String(fases[4]._id));
    expect(String(fases[3].faseOrigenA)).toBe(String(fases[2]._id));

    const pfs = await M.PF.find({ fase: fases[0]._id }).lean();
    expect(pfs.map((p) => p.division).sort()).toEqual(['A', 'A', 'B', 'B']);
    const partidos = await M.Partido.find({ temporada: r.body.temporadaId }).lean();
    expect(partidos.every((p) => p.fechaConfirmada === false && p.estado === 'programado')).toBe(true);
    expect(await M.EP.countDocuments({ partido: { $in: partidos.map((p) => p._id) } })).toBe(4);

    const aviso = await hasta(() => M.Aviso.findOne({ usuario: 'dt1' }).lean());
    expect(aviso.titulo).toContain('Liga Foam Mixto');
  });

  it('al nuevo lo invita, y cuando acepta entra a la temporada y a su división', async () => {
    const nuevo = ids(4, 5)[0];
    // "socia" es admin de la organización, no figura en la liga: igual tiene que aceptar el equipo.
    const r = await alta(repetir({ equipos: [...conocidos(), { equipo: nuevo, zona: 'B' }] }), 'socia');
    expect(r.body).toMatchObject({ inscriptos: 4, invitados: 1, partidos: 0 });
    expect(await M.PT.countDocuments({ temporada: r.body.temporadaId })).toBe(4);

    const s = await M.Solicitud.findOne({ tipo: 'participacion-temporada-crear' });
    expect(s.estado).toBe('pendiente');
    await hasta(() => M.Aviso.findOne({ usuario: 'dt5', tipo: 'solicitud-pendiente' }));
    expect(await M.Aviso.countDocuments({ usuario: 'dt5', tipo: 'solicitud-pendiente' })).toBe(1);

    expect((await pedir('put', `/solicitudes/${s._id}`, { estado: 'aceptado' }, 'jefa')).status).toBe(403);
    expect((await pedir('put', `/solicitudes/${s._id}`, { estado: 'aceptado' }, 'dt5')).status).toBe(200);
    const pt = await M.PT.findOne({ temporada: r.body.temporadaId, equipo: nuevo });
    expect((await M.PF.findOne({ participacionTemporada: pt._id })).division).toBe('B');
  });

  it('si acepta con el torneo empezado queda inscripto pero espera al siguiente, y se le avisa', async () => {
    const nuevo = ids(4, 5)[0];
    const r = await alta(repetir({ equipos: [...conocidos(), { equipo: nuevo, zona: 'B' }] }));
    const apertura = await M.Fase.findOne({ temporada: r.body.temporadaId, nombre: 'Apertura' });
    await M.Fase.updateOne({ _id: apertura._id }, { 'configuracion.movimientos': {} });
    await M.Partido.collection.insertOne({ fase: apertura._id, estado: 'finalizado', equipoLocal: equipos[0]._id, equipoVisitante: equipos[1]._id, marcadorLocal: 1, marcadorVisitante: 0 });
    const s = await M.Solicitud.findOne({ tipo: 'participacion-temporada-crear' });
    expect((await pedir('put', `/solicitudes/${s._id}`, { estado: 'aceptado' }, 'dt5')).status).toBe(200);
    const pt = await M.PT.findOne({ temporada: r.body.temporadaId, equipo: nuevo });
    expect(pt.estado).toBe('activo');
    expect(await M.PF.countDocuments({ participacionTemporada: pt._id })).toBe(0);
    const aviso = await hasta(() => M.Aviso.findOne({ usuario: 'dt5', tipo: 'solicitud-resuelta' }).lean());
    expect(aviso.mensaje).toBe('Apertura ya empezó. Los equipos nuevos entran en Clausura.');
    const aLaOrg = await hasta(() => M.Aviso.findOne({ usuario: 'jefa', tipo: 'solicitud-resuelta' }).lean());
    expect(aLaOrg.mensaje).toContain('entra en el siguiente');
  });

  it('un doble clic no abre dos temporadas', async () => {
    const [a, b] = await Promise.all([alta(repetir({ equipos: conocidos() })), alta(repetir({ equipos: conocidos() }))]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect((await alta(repetir({ equipos: conocidos() }))).body.codigo).toBe('TEMPORADA_REPETIDA');
    expect(await M.Temporada.countDocuments()).toBe(2);
  });

  it.each([
    ['una división con un solo equipo', () => ({ equipos: conocidos().slice(0, 3), generarFixture: true }), 400, 'ZONA_SOLA'],
    ['equipos sin división', () => ({ equipos: conocidos().map((e, i) => (i ? e : { equipo: e.equipo })) }), 400, 'FALTA_ZONA'],
  ])('si falla por %s no queda nada a medias', async (_n, extra, status, codigo) => {
    const antes = await contar();
    const r = await alta(repetir(extra()));
    expect([r.status, r.body.codigo]).toEqual([status, codigo]);
    expect(await contar()).toEqual(antes);
  });

  it('quien no gestiona la liga no puede', async () => {
    expect((await alta(repetir({ equipos: conocidos() }), 'ajeno')).status).toBe(403);
  });
});

describe('liga nueva', () => {
  const nueva = (extra = {}) => ({
    competencia: { organizacion: String(org._id), nombre: 'Liga Cloth Libre', modalidad: 'Cloth', categoria: 'Libre' },
    temporada, formato: 'liga_playoff', clasifican: 4, equipos: ids(0, 2).map((equipo) => ({ equipo })), ...extra,
  });

  it('guarda el nombre, enlaza la tabla con los playoffs e invita a todos', async () => {
    const r = await alta(nueva());
    expect(r.body).toMatchObject({ inscriptos: 0, invitados: 2, partidos: 0 });
    expect((await M.Competencia.findById(r.body.competenciaId)).nombre).toBe('Liga Cloth Libre');
    const [tabla, playoff] = await M.Fase.find({ temporada: r.body.temporadaId }).sort('orden').lean();
    expect(tabla.configuracion.progresion.clasificanDirecto).toBe(4);
    expect(String(tabla.configuracion.progresion.destinoGanadores)).toBe(String(playoff._id));
    expect(String(playoff.faseOrigenA)).toBe(String(tabla._id));
  });

  it.each(['liga', 'grupos_playoff', 'eliminacion'])('acepta el formato %s', async (formato) => {
    const r = await alta(nueva({ formato, clasifican: 2, equipos: ids(0, 2).map((equipo) => ({ equipo, zona: 'A' })) }));
    expect(r.status).toBe(201);
  });

  it('en divisiones crea Apertura y Clausura, cada uno con su promoción y sus reglas', async () => {
    const movimientos = { descienden: 1, ascienden: 2, promocion: 1 };
    const pedido = (nombre, extra) => alta({ competencia: { organizacion: String(org._id), nombre, modalidad: 'Cloth', categoria: 'Mixto' }, temporada, formato: 'liga', equipos: [], ...extra });
    const fasesDe = async (r) => M.Fase.find({ temporada: r.body.temporadaId }).sort('orden').lean();

    const dos = await fasesDe(await pedido('Dos', { torneos: 2, movimientos }));
    expect(dos.map((f) => [f.nombre, f.tipo])).toEqual([['Apertura', 'liga'], ['Promoción Apertura', 'promocion'], ['Clausura', 'liga'], ['Promoción Clausura', 'promocion']]);
    expect([dos[1].faseOrigenA, dos[3].faseOrigenA]).toEqual([dos[0]._id, dos[2]._id]);
    expect([dos[0], dos[2]].map((f) => f.configuracion.movimientos)).toEqual([0, 1].map(() => expect.objectContaining({ ...movimientos, cubreBaja: 'perdedor_promocion' })));

    expect((await fasesDe(await pedido('Una', { movimientos: { promocion: 0 } }))).map((f) => f.nombre)).toEqual(['Fase Regular']);
    const sinReglas = await fasesDe(await pedido('Sin', {}));
    expect([sinReglas.length, sinReglas[0].configuracion.movimientos]).toEqual([1, null]);
    expect((await pedido('Mal', { torneos: 3 })).status).toBe(400);
    expect((await pedido('Mal', { movimientos: { ascienden: 99 } })).status).toBe(400);
  });

  it('no arma partidos si todavía nadie aceptó, y no guarda nada', async () => {
    const antes = await contar();
    expect((await alta(nueva({ generarFixture: true }))).body.codigo).toBe('POCOS_EQUIPOS');
    expect(await contar()).toEqual(antes);
  });

  it('rechaza un nombre repetido, a un ajeno y un pedido incompleto', async () => {
    const c = { organizacion: String(org._id), nombre: 'liga foam mixto', modalidad: 'Foam', categoria: 'Mixto' };
    expect((await alta(nueva({ competencia: c }))).body.codigo).toBe('LIGA_REPETIDA');
    expect((await alta(nueva(), 'ajeno')).status).toBe(403);
    expect((await alta(nueva({ temporada: { nombre: '2027' } }))).status).toBe(400);
    expect((await alta(nueva({ temporada: { ...temporada, fechaFin: '2026-01-01' } }))).status).toBe(400);
  });
});

describe('los equipos entran sin que los valide un admin de Overtime', () => {
  const verificado = async (i) => { const e = await M.Equipo.findById(equipos[i]._id).lean(); return [e.verificado, e.verificadoPor]; };
  const solicitar = (equipo, uid) => pedir('post', '/solicitudes', { tipo: 'participacion-temporada-crear', datosPropuestos: { equipoId: String(equipo._id), temporadaId: String(vieja._id) } }, uid);

  it('uno que ya jugó la liga entra directo y queda reconocido', async () => {
    await M.Equipo.updateOne({ _id: equipos[0]._id }, { verificado: false });
    const r = await alta({ competenciaId: String(liga._id), formato: 'liga', temporada, equipos: ids(0, 2).map((equipo) => ({ equipo })) });
    expect(r.body).toMatchObject({ inscriptos: 2, invitados: 0 });
    expect(await verificado(0)).toEqual([true, 'jefa']);
  });

  it('uno nuevo pide entrar y queda reconocido recién cuando la liga lo acepta', async () => {
    const s = await solicitar(equipos[7], 'dt8');
    expect(s.status).toBe(201);
    expect((await verificado(7))[0]).toBe(false);
    expect((await pedir('put', `/solicitudes/${s.body._id}`, { estado: 'aceptado' }, 'dt8')).status).toBe(403);
    expect((await pedir('put', `/solicitudes/${s.body._id}`, { estado: 'aceptado' }, 'jefa')).status).toBe(200);
    expect(await verificado(7)).toEqual([true, 'jefa']);
  });

  it('un equipo no se inscribe solo ni usa una invitación para entrar a otra liga', async () => {
    const equipo = String(equipos[7]._id);
    expect((await pedir('post', '/inscripciones', { equipo, temporada: String(vieja._id) }, 'dt8')).status).toBe(403);

    const otra = await M.Temporada.create({ competencia: new mongoose.Types.ObjectId(), nombre: 'Ajena', creadoPor: 'x' });
    const propia = await M.PT.findOne({ equipo: equipos[0]._id });
    expect((await pedir('put', `/inscripciones/${propia._id}`, { temporada: String(otra._id) }, 'dt1')).status).toBe(403);

    const s = await solicitar(equipos[7], 'jefa');
    await pedir('put', `/solicitudes/${s.body._id}`, { estado: 'aceptado', datosPropuestos: { equipoId: equipo, temporadaId: String(otra._id) } }, 'dt8');
    expect(await M.PT.countDocuments({ temporada: otra._id })).toBe(0);
    expect(await M.PT.countDocuments({ temporada: vieja._id, equipo })).toBe(1);
  });

  it('la organización inscribe directo y el equipo queda reconocido', async () => {
    expect((await pedir('post', '/inscripciones', { equipo: String(equipos[7]._id), temporada: String(vieja._id) }, 'socia')).status).toBe(201);
    expect(await verificado(7)).toEqual([true, 'socia']);
  });
});

it('"Generar fixture" deja los partidos con fecha a confirmar', async () => {
  const fase = await M.Fase.create({ temporada: vieja._id, nombre: 'Extra', tipo: 'liga', orden: 9, creadoPor: 'jefa', administradores: ['jefa'] });
  const pts = await M.PT.find({ temporada: vieja._id });
  await M.PF.create(pts.slice(0, 3).map((pt) => ({ participacionTemporada: pt._id, fase: fase._id })));
  const r = await pedir('post', `/fases/${fase._id}/generar-fixture`);
  expect([r.status, r.body.cantidad]).toEqual([201, 3]);
  expect(await M.Partido.countDocuments({ fase: fase._id, fechaConfirmada: false })).toBe(3);
  expect((await pedir('post', `/fases/${fase._id}/generar-fixture`)).status).toBe(400);
});
