import { afterAll, beforeAll, expect, it } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const M = {};
let mongo, app;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  for (const [k, v] of Object.entries({
    Org: 'Organizacion', Competencia: 'Competencia/Competencia', Temporada: 'Competencia/Temporada', Equipo: 'Equipo/Equipo',
    PT: 'Equipo/ParticipacionTemporada', Jugador: 'Jugador/Jugador', JE: 'Jugador/JugadorEquipo', JT: 'Jugador/JugadorTemporada',
  })) M[k] = await cargar(`models/${v}.js`);
  app = express();
  app.use('/', await cargar('routes/Jugadores/jugadorTemporada.js'));
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

it('muestra las temporadas de sus equipos, sin repetir ni inventar', async () => {
  const por = { creadoPor: 'u' };
  const org = await M.Org.create({ nombre: 'Org', ...por });
  const [osos, ex] = await M.Equipo.create([{ nombre: 'Osos', ...por }, { nombre: 'Ex', ...por }], { ordered: true });
  const ana = await M.Jugador.create({ nombre: 'Ana', genero: 'femenino', ...por });
  const contrato = await M.JE.create({ jugador: ana._id, equipo: osos._id, desde: '2026-06-01', origen: 'equipo', ...por });
  await M.JE.create({ jugador: ana._id, equipo: ex._id, desde: '2024-01-01', hasta: '2024-12-31', origen: 'equipo', ...por });
  const inscribir = async (nombre, categoria, equipo, datos = {}, estado = 'activo') => {
    const competencia = await M.Competencia.create({ nombre, organizacion: org._id, modalidad: 'Foam', categoria, tipo: 'liga', fechaInicio: new Date(), ...por });
    const temporada = await M.Temporada.create({ competencia: competencia._id, nombre: 'T', ...por, ...datos });
    return M.PT.create({ equipo: equipo._id, temporada: temporada._id, estado, ...por });
  };
  const enLista = await inscribir('En lista', 'Mixto', osos, { fechaInicio: '2026-07-01' });
  await M.JT.create({ jugadorEquipo: contrato._id, jugador: ana._id, participacionTemporada: enLista._id, estado: 'aceptado', ...por });
  await inscribir('Sin lista', 'Femenino', osos, { fechaInicio: '2027-03-01' });
  await inscribir('Otra categoría', 'Masculino', osos, { fechaInicio: '2027-03-01' });
  await inscribir('Antes de llegar', 'Mixto', osos, { fechaInicio: '2025-03-01', fechaFin: '2025-11-01', estado: 'finalizada' });
  await inscribir('Se bajaron', 'Mixto', osos, { fechaInicio: '2027-03-01' }, 'baja');
  await inscribir('Con el ex', 'Mixto', ex, { fechaInicio: '2024-03-01', fechaFin: '2024-11-01', estado: 'finalizada' });
  await inscribir('Ex sin ella', 'Mixto', ex, { fechaInicio: '2027-03-01' });

  const { body } = await request(app).get('/temporadas-jugador').query({ jugador: String(ana._id) }).expect(200);
  expect(body.map((t) => [t.competencia.nombre, t.equipo.nombre, t.enLista, t.finalizada]).sort()).toEqual([
    ['Con el ex', 'Ex', false, true], ['En lista', 'Osos', true, false], ['Sin lista', 'Osos', false, false],
  ]);
});
