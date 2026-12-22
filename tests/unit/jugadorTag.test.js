import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Jugador from '../../src/models/Jugador/Jugador.js';

/**
 * El nombre puede repetirse; el tag no. Se genera solo al crear y el índice único de la base
 * garantiza que dos jugadores no compartan tag.
 */
let mongo;
const creador = 'u-creador';

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Jugador.syncIndexes();
}, 60000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await Jugador.deleteMany({});
});

test('dos jugadores con el mismo nombre reciben tags distintos', async () => {
  const a = await Jugador.create({ nombre: 'Sofía González', creadoPor: creador });
  const b = await Jugador.create({ nombre: 'Sofía González', creadoPor: creador });
  expect(a.tag).toBe('sofia.gonzalez');
  expect(b.tag).toBe('sofia.gonzalez2');
});

test('si viene un tag válido se respeta', async () => {
  const j = await Jugador.create({ nombre: 'Sofía González', tag: 'sofi.g', creadoPor: creador });
  expect(j.tag).toBe('sofi.g');
});

test('un tag con formato inválido se rechaza', async () => {
  await expect(
    Jugador.create({ nombre: 'Ana', tag: 'NO VALIDO!', creadoPor: creador })
  ).rejects.toThrow(/Tag inválido/);
});

test('no se pueden guardar dos jugadores con el mismo tag', async () => {
  await Jugador.create({ nombre: 'Ana', tag: 'ana.r', creadoPor: creador });
  await expect(
    Jugador.create({ nombre: 'Otra Ana', tag: 'ana.r', creadoPor: creador })
  ).rejects.toThrow(/E11000|duplicate/);
});

test('fichas sin tag (viejas) no chocan entre sí en el índice', async () => {
  await Jugador.collection.insertOne({ nombre: 'Vieja 1', creadoPor: creador });
  await Jugador.collection.insertOne({ nombre: 'Vieja 2', creadoPor: creador });
  const n = await Jugador.countDocuments({ tag: { $exists: false } });
  expect(n).toBe(2);
});
