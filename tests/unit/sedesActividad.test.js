import { afterAll, beforeAll, expect, it } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
let app, mongo, Sede, Recurrente;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  Sede = await cargar('models/Sede/Sede.js');
  Recurrente = await cargar('models/Actividad/ActividadRecurrente.js');
  app = express();
  app.use('/sedes', await cargar('routes/Sede/sede.js'));
}, 120000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

it('muestra el horario de lo abierto y de lo cerrado sólo que existe', async () => {
  const crear = async (nombre) => String((await Sede.create({ nombre, creadoPor: 'x' }))._id);
  const [moran, lynch, tesei, besada] = [await crear('Club Moran'), await crear('Club Social Lynch'), await crear('Club Tesei'), await crear('Club Besada')];
  const equipo = new mongoose.Types.ObjectId();
  const r = (datos) => Recurrente.create({ nombre: 'Algo', tipo: 'lod', diaSemana: 'viernes', horaInicio: '23:00', horaFin: '00:30', creadoPor: 'x', ...datos });
  await r({ nombre: 'LoD', sede: moran });
  await r({ nombre: 'Secreta', sede: moran, visibilidadPublica: false });
  await r({ nombre: 'Pausada', sede: besada, activa: false });
  await r({ nombre: 'Entrena Lobos', tipo: 'entrenamiento', equipo, ubicacion: 'Social Lynch', horaInicio: '19:15' });
  await r({ nombre: 'Terminado', tipo: 'entrenamiento', equipo, ubicacion: 'Club Besada', hasta: '2020-01-01' });
  await r({ nombre: 'Liga', sede: tesei, abiertoA: 'solo_competencia', horaInicio: '18:45' });

  const lobos = (await (await cargar('models/Equipo/Equipo.js')).collection.insertOne({ nombre: 'Pumas' })).insertedId;
  await r({ nombre: 'Entrenamiento', tipo: 'entrenamiento', equipo: lobos, abierto: true, sede: besada, horaInicio: '20:30' });

  const res = await request(app).get('/sedes/actividad').expect(200);
  const por = Object.fromEntries(res.body.map((s) => [s.sede, s]));
  expect(Object.keys(por).sort()).toEqual([moran, lynch, tesei, besada].sort());
  expect(por[besada]).toMatchObject({ cerrada: false, abiertas: [{ nombre: 'Entrenamiento de Pumas', horaInicio: '20:30' }] });
  expect(por[moran]).toMatchObject({ cerrada: false, abiertas: [{ nombre: 'LoD', diaSemana: 'viernes', horaInicio: '23:00', horaFin: '00:30' }] });
  expect(por[lynch]).toEqual({ sede: lynch, abiertas: [], cerrada: true });
  expect(por[tesei]).toEqual({ sede: tesei, abiertas: [], cerrada: true });
  expect(JSON.stringify(res.body)).not.toMatch(/Lobos|Secreta|19:15|18:45|equipo/);
});

it('la lista de sedes trae el nombre de con quién se comparte', async () => {
  const equipo = (await (await cargar('models/Equipo/Equipo.js')).collection.insertOne({ nombre: 'MORAN' })).insertedId;
  const organizacion = new mongoose.Types.ObjectId();
  await Sede.create({ nombre: 'Compartida', creadoPor: 'x', organizacion, compartidaCon: [{ tipo: 'equipo', equipo, usos: ['local'] }] });

  const [sede] = (await request(app).get(`/sedes?organizacion=${organizacion}`).expect(200)).body;
  expect(sede.compartidaCon[0]).toMatchObject({ tipo: 'equipo', equipo: { _id: String(equipo), nombre: 'MORAN' }, usos: ['local'] });
});
