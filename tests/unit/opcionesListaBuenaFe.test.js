import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, _res, next) => { req.user = { uid: req.headers['x-uid'], id: req.headers['x-uid'], rol: 'lector' }; next(); },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
let mongo, app;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = express();
  app.use('/', await cargar('routes/Jugadores/jugadorTemporada.js'));
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

it('quien organiza ve el plantel para armar la lista, y un extraño no', async () => {
  const de = async (m) => cargar(`models/${m}.js`);
  const org = await (await de('Organizacion')).create({ nombre: 'Org', creadoPor: 'organiza', administradores: ['organiza'] });
  const competencia = await (await de('Competencia/Competencia')).create({
    nombre: 'Liga', organizacion: org._id, modalidad: 'Foam', categoria: 'Mixto', tipo: 'liga', fechaInicio: new Date(), creadoPor: 'organiza', administradores: ['organiza'],
  });
  const temporada = await (await de('Competencia/Temporada')).create({ competencia: competencia._id, nombre: '2027', creadoPor: 'organiza' });
  const equipo = await (await de('Equipo/Equipo')).create({ nombre: 'Osos', creadoPor: 'dt', administradores: ['dt'] });
  const pt = await (await de('Equipo/ParticipacionTemporada')).create({ equipo: equipo._id, temporada: temporada._id, creadoPor: 'organiza' });
  const ana = await (await de('Jugador/Jugador')).create({ nombre: 'Ana', creadoPor: 'dt' });
  await (await de('Jugador/JugadorEquipo')).create({ jugador: ana._id, equipo: equipo._id, origen: 'equipo', creadoPor: 'dt' });

  const pedir = (uid) => request(app).get('/opciones').query({ participacionTemporada: String(pt._id) }).set('x-uid', uid);
  for (const uid of ['organiza', 'dt']) {
    const r = await pedir(uid);
    expect([uid, r.status, r.body.map?.((o) => o.jugador.nombre)]).toEqual([uid, 200, ['Ana']]);
  }
  expect((await pedir('nadie')).status).toBe(403);
});
