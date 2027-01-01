import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, res, next) => { req.user = { uid: 'jefa', rol: 'lector' }; next(); },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const M = {};
let app, mongo, org, equipo, foam, cloth, t;
const pedir = (metodo, ruta, body) => request(app)[metodo](ruta).send(body);
const existe = async (Modelo, doc) => Boolean(await Modelo.exists({ _id: doc._id ?? doc }));

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  const modelos = {
    Org: 'Organizacion', Miembro: 'Organizacion/MiembroOrganizacion', Certamen: 'Competencia/Certamen', Edicion: 'Competencia/Edicion',
    Anfitriona: 'Competencia/Anfitriona', Competencia: 'Competencia/Competencia', Temporada: 'Competencia/Temporada', Fase: 'Competencia/Fase',
    Equipo: 'Equipo/Equipo', PT: 'Equipo/ParticipacionTemporada', PF: 'Equipo/ParticipacionFase', EC: 'Equipo/EquipoCompetencia',
    Partido: 'Partido/Partido', PlayerRating: 'Jugador/PlayerRating', RatingPeriodo: 'Jugador/RatingPeriodo',
    Jugador: 'Jugador/Jugador', Usuario: 'Usuario',
  };
  for (const [nombre, ruta] of Object.entries(modelos)) M[nombre] = await cargar(`models/${ruta}.js`);
  app = express();
  app.use(express.json());
  app.use('/competencias', await cargar('routes/Competencias/competencias.js'));
  app.use('/temporadas', await cargar('routes/Competencias/temporadas.js'));
  app.use('/fases', await cargar('routes/Competencias/fases.js'));
  app.use('/certamenes', await cargar('routes/Competencias/certamenes.js'));
  app.use('/equipos', await cargar('routes/Equipos/equipos.js'));
  app.use('/ranked', await cargar('routes/ranked.js'));
  await Promise.all(Object.values(M).map((m) => m.createCollection()));
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

const competencia = (modalidad, categoria, extra = {}) => M.Competencia.create({
  nombre: `${modalidad} ${categoria}`, modalidad, categoria, organizacion: org._id, tipo: 'liga', fechaInicio: new Date('2026-01-01'), creadoPor: 'jefa', ...extra,
});
const partido = (extra) => M.Partido.collection.insertOne({ modalidad: 'Foam', categoria: 'Mixto', ...extra });
const tabla = (extra) => M.PlayerRating.collection.insertOne({ playerId: new mongoose.Types.ObjectId(), modalidad: 'Foam', categoria: 'Mixto', rating: 1516, matchesPlayed: 1, ...extra });
const inscribir = (estado = 'activo') => M.PT.create({ equipo: equipo._id, temporada: t._id, estado, creadoPor: 'jefa' });

beforeEach(async () => {
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  org = await M.Org.create({ nombre: 'Argentina', creadoPor: 'jefa' });
  equipo = await M.Equipo.create({ nombre: 'Linces', creadoPor: 'dt' });
  const certamen = await M.Certamen.create({ nombre: 'Nacional', organizacion: org._id, creadoPor: 'jefa' });
  foam = await competencia('Foam', 'Mixto', { certamen: certamen._id });
  cloth = await competencia('Cloth', 'Mixto', { certamen: certamen._id });
  t = await M.Temporada.create({ competencia: foam._id, nombre: '2026', fechaInicio: new Date('2026-08-01'), creadoPor: 'jefa' });
});

describe('borrar', () => {
  const cargas = {
    partidos: () => partido({ competencia: foam._id, temporada: t._id }),
    ranking: () => tabla({ competenciaId: foam._id, temporadaId: t._id }),
    'equipos inscriptos': () => inscribir(),
  };
  it.each(Object.entries(cargas))('con %s no se borra ni la competencia ni la temporada', async (que, cargarDatos) => {
    await cargarDatos();
    for (const ruta of [`/competencias/${foam.id}`, `/temporadas/${t.id}`]) {
      const r = await pedir('delete', ruta);
      expect([ruta, r.status, r.body.error]).toEqual([ruta, 409, expect.stringContaining(que)]);
    }
    expect(await existe(M.Competencia, foam) && await existe(M.Temporada, t)).toBe(true);
  });

  it('una LoD con ranking por cuartos tampoco', async () => {
    await M.RatingPeriodo.create({ playerId: new mongoose.Types.ObjectId(), competenciaId: cloth._id, periodo: '2027-Q1', matchesPlayed: 2 });
    expect((await pedir('delete', `/competencias/${cloth.id}`)).status).toBe(409);
  });

  it('una temporada vacía se lleva sus fases, los equipos dados de baja, su edición y quién la recibía', async () => {
    const baja = await inscribir('baja');
    const fase = await M.Fase.create({ temporada: t._id, nombre: 'Liga', tipo: 'liga', creadoPor: 'jefa' });
    await M.PF.create({ participacionTemporada: baja._id, fase: fase._id });
    const anfitriona = await M.Anfitriona.create({ edicion: t.edicion, duenia: org._id, anfitriona: new mongoose.Types.ObjectId(), estado: 'activa', pedidaPor: 'jefa', vence: new Date() });
    expect((await pedir('delete', `/temporadas/${t.id}`)).status).toBe(200);
    expect(await Promise.all([M.Temporada, M.Fase, M.PT, M.PF, M.Edicion].map((m) => m.countDocuments()))).toEqual([0, 0, 0, 0, 0]);
    expect(await M.Anfitriona.findById(anfitriona._id).lean()).toMatchObject({ estado: 'terminada', vigente: false });
  });

  it('la edición queda si otra categoría la juega', async () => {
    await M.Temporada.create({ competencia: cloth._id, nombre: '2026', creadoPor: 'jefa' });
    expect((await pedir('delete', `/temporadas/${t.id}`)).status).toBe(200);
    expect(await existe(M.Edicion, t.edicion)).toBe(true);
  });

  it('al borrar la última categoría vacía desaparece el certamen', async () => {
    expect((await pedir('delete', `/competencias/${foam.id}`)).status).toBe(200);
    expect(await existe(M.Certamen, foam.certamen)).toBe(true);
    expect(await existe(M.Temporada, t)).toBe(false);
    expect((await pedir('delete', `/competencias/${cloth.id}`)).status).toBe(200);
    expect(await M.Certamen.countDocuments()).toBe(0);
  });

  it('una fase con partidos o con posiciones a mano no se borra; vacía sí', async () => {
    const nueva = (nombre) => M.Fase.create({ temporada: t._id, nombre, tipo: 'liga', creadoPor: 'jefa' });
    const [jugada, aMano, vacia] = [await nueva('A'), await nueva('B'), await nueva('C')];
    const pt = await inscribir();
    await partido({ fase: jugada._id });
    await M.PF.create({ participacionTemporada: pt._id, fase: aMano._id, posicion: 1 });
    await M.PF.create({ participacionTemporada: pt._id, fase: vacia._id });
    const r = [];
    for (const f of [jugada, aMano, vacia]) r.push((await pedir('delete', `/fases/${f.id}`)).status);
    expect(r).toEqual([409, 409, 200]);
    expect([await existe(M.PT, pt), await M.PF.countDocuments({ fase: vacia._id })]).toEqual([true, 0]);
  });
});

describe('editar', () => {
  it('con partidos no cambia modalidad, categoría ni ranking, pero sí el resto', async () => {
    await partido({ competencia: foam._id });
    for (const cambio of [{ modalidad: 'Cloth' }, { categoria: 'Libre' }, { rankedEnabled: true }]) {
      const r = await pedir('put', `/competencias/${foam.id}`, cambio);
      expect([cambio, r.status, r.body.error]).toEqual([cambio, 409, expect.stringContaining('Ya tiene partidos')]);
    }
    const r = await pedir('put', `/competencias/${foam.id}`, { nombre: 'Otro', modalidad: 'Foam', categoria: 'Mixto', rankedEnabled: false });
    expect([r.status, r.body.nombre]).toEqual([200, 'Otro']);
    expect((await request(app).get(`/competencias/${foam.id}/detalle`)).body.tiene).toBe('partidos');
  });

  it('vacía cambia, salvo que repita una categoría o mezcle una LoD con un torneo', async () => {
    expect((await request(app).get(`/competencias/${foam.id}/detalle`)).body.tiene).toBeNull();
    expect((await pedir('put', `/competencias/${foam.id}`, { modalidad: 'Cloth' })).status).toBe(409);
    expect((await pedir('put', `/competencias/${foam.id}`, { rankedEnabled: true })).status).toBe(409);
    expect((await pedir('put', `/competencias/${foam.id}`, { categoria: 'Libre' })).status).toBe(200);
  });

  it('no junta una LoD con un torneo, ni arma una edición en una LoD', async () => {
    const lod = await competencia('Foam', 'Libre', { rankedEnabled: true });
    expect((await pedir('put', `/certamenes/de/${lod.id}`, { certamen: String(foam.certamen) })).status).toBe(409);
    const { certamen } = (await pedir('put', `/certamenes/de/${lod.id}`, { nombre: 'LoD' })).body;
    const r = await pedir('post', `/certamenes/alta-guiada`, {
      certamenId: certamen, temporada: { nombre: '2027', fechaInicio: '2027-03-01' },
      categorias: [{ modalidad: 'Cloth', categoria: 'Libre', formato: 'liga', equipos: [] }],
    });
    expect([r.status, r.body.message ?? r.body.error]).toEqual([409, expect.stringContaining('LoD')]);
    expect(await M.Competencia.countDocuments({ certamen })).toBe(1);
  });

  it('dos temporadas de la misma competencia no se llaman igual', async () => {
    expect((await pedir('post', '/temporadas', { competencia: foam.id, nombre: ' 2026 ' })).status).toBe(409);
    expect((await pedir('post', '/temporadas', { competencia: cloth.id, nombre: '2026' })).status).toBe(201);
    const otra = (await pedir('post', '/temporadas', { competencia: foam.id, nombre: 'Apertura' })).body;
    expect((await pedir('put', `/temporadas/${otra._id}`, { nombre: '2026' })).status).toBe(409);
    expect((await pedir('put', `/temporadas/${otra._id}`, { nombre: 'apertura' })).status).toBe(200);
  });

  it('una temporada con ranking cerrado no pasa a otro cuarto, pero sí se edita', async () => {
    await tabla({ competenciaId: foam._id, temporadaId: t._id });
    expect((await pedir('put', `/temporadas/${t.id}`, { fechaInicio: '2026-11-01' })).status).toBe(409);
    expect((await pedir('put', `/temporadas/${t.id}`, { fechaInicio: null })).status).toBe(409);
    expect((await pedir('put', `/temporadas/${t.id}`, { fechaInicio: '2026-08-10', descripcion: 'x' })).status).toBe(200);
  });
});

it('los equipos de color de las LoD no salen en la lista ni en el buscador', async () => {
  await M.Equipo.create(['Ranked Rojo', 'Ranked Azul', 'Rojo Club'].map((nombre) => ({ nombre, creadoPor: 'x' })));
  const nombres = async (q) => (await request(app).get(`/equipos${q}`)).body.items.map((e) => e.nombre).sort();
  expect(await nombres('')).toEqual(['Linces', 'Rojo Club']);
  expect(await nombres('?search=rojo')).toEqual(['Rojo Club']);
});

it('cada cuarto del ranking dice si tiene tabla en esa modalidad', async () => {
  const jugador = new mongoose.Types.ObjectId();
  await M.Jugador.collection.insertOne({ _id: jugador, nombre: 'Ana' });
  const fila = { playerId: jugador, categoria: 'Libre', matchesPlayed: 1 };
  await M.RatingPeriodo.create([{ ...fila, periodo: '2026-Q4', modalidad: 'Foam' }, { ...fila, periodo: '2027-Q1', modalidad: 'Cloth' }]);
  const conDatos = async (q) => (await request(app).get(`/ranked/periods${q}`)).body.items.filter((i) => i.conDatos).map((i) => i._id);
  expect(await conDatos('?modalidad=Foam&categoria=Libre')).toEqual(['2026-Q4']);
  expect(await conDatos('')).toEqual(['2026-Q4', '2027-Q1']);
});
