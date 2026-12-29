import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Partido from '../../src/models/Partido/Partido.js';
import '../../src/models/Competencia/Fase.js';
import '../../src/models/Competencia/Competencia.js';
import '../../src/models/Equipo/ParticipacionFase.js';

let mongo;
const { Types } = mongoose;
const osos = new Types.ObjectId();
const lobos = new Types.ObjectId();
const base = { fecha: new Date('2026-05-01'), modalidad: 'Foam', categoria: 'Mixto', creadoPor: 'u1' };

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await mongoose.connection.collection('equipos').insertMany([{ _id: osos, nombre: 'Osos' }, { _id: lobos, nombre: 'Lobos' }]);
}, 60000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

it('con los equipos como id, guarda sus nombres reales', async () => {
  const p = await Partido.create({ ...base, equipoLocal: osos, equipoVisitante: lobos });
  expect(p.nombrePartido).toBe('Osos vs Lobos - Mixto - Foam');
});

it('sin rival definido queda sin nombre, y lo toma al definirse', async () => {
  const p = await Partido.create({ ...base, equipoLocal: osos });
  expect(p.nombrePartido).toBeUndefined();
  p.equipoVisitante = lobos;
  await p.save();
  expect(p.nombrePartido).toBe('Osos vs Lobos - Mixto - Foam');
});

it('respeta el nombre puesto a mano', async () => {
  const p = await Partido.create({ ...base, equipoLocal: osos, equipoVisitante: lobos, nombrePartido: 'Final' });
  expect(p.nombrePartido).toBe('Final');
});
