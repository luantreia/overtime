import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { obtenerFilasJugadorPorPartido } from '../../src/services/filasJugadorService.js';

/** La estadística oficial de carga directa no llegaba al resumen del jugador: no sumaba. */
let mongo;
const { Types } = mongoose;
const c = (nombre) => mongoose.connection.collection(nombre);
const jugador = new Types.ObjectId();
const opciones = { estadosVisibles: ['publica'] };

const partidoCon = async (modoEstadisticas, { sets, manual, estado = 'publica' }) => {
  const partido = new Types.ObjectId();
  const jugadorPartido = new Types.ObjectId();
  await c('partidos').insertOne({ _id: partido, fecha: new Date('2026-05-01'), modoEstadisticas, nombrePartido: 'Osos vs Lobos' });
  await c('jugadorpartidos').insertOne({ _id: jugadorPartido, jugador, partido });
  if (sets) await c('estadisticasjugadorpartidos').insertOne({ jugadorPartido, estadoPublicacion: 'publica', ...sets });
  if (manual) await c('estadisticasjugadorpartidomanuals').insertOne({ jugadorPartido, estadoPublicacion: estado, ...manual });
};
const n = (hits) => ({ throws: 10, hits, outs: 0, catches: 0 });

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
}, 60000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await mongoose.connection.db.dropDatabase();
});
const hits = async () => (await obtenerFilasJugadorPorPartido(String(jugador), opciones)).map((f) => [f.fuente, f.hits]);

it('en modo manual usa la carga directa, aunque haya un total en cero', async () => {
  await partidoCon('manual', { sets: { throws: 0, hits: 0, outs: 0, catches: 0 }, manual: n(4) });
  expect(await hits()).toEqual([['oficial', 4]]);
});

it('en modo automático no la cuenta, así no se suma dos veces', async () => {
  await partidoCon('automatico', { sets: n(3), manual: n(4) });
  expect(await hits()).toEqual([['oficial', 3]]);
});

it('no muestra una carga directa que quien mira no puede ver', async () => {
  await partidoCon('manual', { manual: n(4), estado: 'pendiente_aprobacion' });
  expect(await hits()).toEqual([]);
});
