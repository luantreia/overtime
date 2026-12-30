import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, _res, next) => { req.user = { uid: 'jefa', id: 'jefa', rol: 'lector' }; next(); },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
let mongo, app;
const M = {};

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  for (const [k, v] of Object.entries({
    Org: 'Organizacion', Competencia: 'Competencia/Competencia', Temporada: 'Competencia/Temporada', Fase: 'Competencia/Fase',
    Equipo: 'Equipo/Equipo', PT: 'Equipo/ParticipacionTemporada', PF: 'Equipo/ParticipacionFase', Partido: 'Partido/Partido',
  })) M[k] = await cargar(`models/${v}.js`);
  app = express();
  app.use(express.json());
  app.use('/fases', await cargar('routes/Competencias/fases.js'));
  jest.spyOn(console, 'log').mockImplementation(() => {});
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

it('avisa si faltan partidos, corona al primero y lo vuelve a decidir si se reabre', async () => {
  const org = await M.Org.create({ nombre: 'Org', creadoPor: 'jefa', administradores: ['jefa'] });
  const competencia = await M.Competencia.create({
    nombre: 'Liga', organizacion: org._id, modalidad: 'Foam', categoria: 'Mixto', tipo: 'liga', fechaInicio: new Date(), creadoPor: 'jefa', administradores: ['jefa'],
  });
  const temporada = await M.Temporada.create({ competencia: competencia._id, nombre: '2027', creadoPor: 'jefa' });
  const fase = await M.Fase.create({ temporada: temporada._id, nombre: 'Liga', tipo: 'liga', orden: 0, creadoPor: 'jefa' });
  const [a, b] = await M.Equipo.create([{ nombre: 'A', creadoPor: 'dt' }, { nombre: 'B', creadoPor: 'dt' }]);
  const pts = await M.PT.create([a, b].map((e) => ({ equipo: e._id, temporada: temporada._id, creadoPor: 'jefa' })));
  const pfs = await M.PF.create(pts.map((pt) => ({ participacionTemporada: pt._id, fase: fase._id })));
  const partido = await M.Partido.collection.insertOne({ fase: fase._id, temporada: temporada._id, equipoLocal: a._id, equipoVisitante: b._id, estado: 'programado' });
  const cerrar = (body = {}) => request(app).post(`/fases/${fase._id}/finalizar`).send(body);
  const poner = async (i, puntos) => M.PF.updateOne({ _id: pfs[i]._id }, { puntos, partidosJugados: 1 });
  const campeon = async () => String((await M.Temporada.findById(temporada._id).lean()).ganador);
  const reabrir = () => request(app).put(`/fases/${fase._id}`).send({ estado: 'en_curso' }).expect(200);

  const falta = await cerrar();
  expect([falta.status, falta.body.pendientes]).toEqual([409, 1]);
  expect((await M.Fase.findById(fase._id).lean()).estado).not.toBe('finalizada');

  // Cerrada a la fuerza sin nada jugado: no hay a quién coronar.
  expect((await cerrar({ forzar: true })).body.detalles.campeon).toBeNull();
  await reabrir();

  await M.Partido.collection.updateOne({ _id: partido.insertedId }, { $set: { estado: 'finalizado', marcadorLocal: 3, marcadorVisitante: 1 } });
  await poner(0, 3); await poner(1, 0);
  expect((await cerrar()).body.detalles.campeon).toBe('A');

  await reabrir();
  expect(await campeon()).toBe('null');
  await poner(0, 0); await poner(1, 3);
  expect((await cerrar()).body.detalles.campeon).toBe('B');
  expect(await campeon()).toBe(String(b._id));
});
