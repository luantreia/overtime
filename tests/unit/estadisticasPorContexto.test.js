import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { obtenerFilasJugadorPorPartido } from '../../src/services/filasJugadorService.js';
import { obtenerLodDeJugador } from '../../src/services/lodJugadorService.js';

/** El resumen del jugador dice con qué equipo, competencia y temporada jugó, y el detalle por set. */
let mongo;
const { Types } = mongoose;
const id = () => new Types.ObjectId();
const c = (nombre) => mongoose.connection.collection(nombre);
const jugador = id();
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
const filas = () => obtenerFilasJugadorPorPartido(String(jugador), { estadosVisibles: ['publica'] });

it('oficial: equipo, competencia, temporada desde la fase y sets en orden', async () => {
  const [equipo, competencia, temporada, fase, partido, jp, s1, s2, oculto] = Array.from({ length: 9 }, id);
  await c('equipos').insertOne({ _id: equipo, nombre: 'Cerberus' });
  await c('competencias').insertOne({ _id: competencia, nombre: 'Liga' });
  await c('temporadas').insertOne({ _id: temporada, nombre: 'Clausura' });
  await c('fases').insertOne({ _id: fase, nombre: 'Playoffs', temporada });
  await c('partidos').insertOne({ _id: partido, fecha: new Date('2026-05-01'), competencia, fase, modalidad: 'Foam' });
  await c('jugadorpartidos').insertOne({ _id: jp, jugador, partido, equipo });
  await c('estadisticasjugadorpartidos').insertOne({ jugadorPartido: jp, estadoPublicacion: 'publica', ...n(5) });
  await c('setpartidos').insertMany([
    { _id: s2, partido, numeroSet: 2 }, { _id: s1, partido, numeroSet: 1 }, { _id: oculto, partido, numeroSet: 3 },
  ]);
  await c('estadisticasjugadorsets').insertMany([
    { set: s2, jugadorPartido: jp, estadoPublicacion: 'publica', ...n(3) },
    { set: s1, jugadorPartido: jp, estadoPublicacion: 'publica', ...n(2) },
    { set: oculto, jugadorPartido: jp, estadoPublicacion: 'pendiente_aprobacion', ...n(9) },
  ]);
  const [f] = await filas();
  expect(f).toMatchObject({
    equipo: { nombre: 'Cerberus' }, competencia: { nombre: 'Liga' }, temporada: { nombre: 'Clausura' },
    fase: { nombre: 'Playoffs' }, lod: false, modalidad: 'Foam',
  });
  expect(f.sets.map((s) => [s.numero, s.hits])).toEqual([[1, 2], [2, 3]]);
});

it('planilla: usa el equipo de la planilla y sus sets', async () => {
  const [equipo, partido, planilla, presente, set] = Array.from({ length: 5 }, id);
  await c('equipos').insertOne({ _id: equipo, nombre: 'Lynch' });
  await c('partidos').insertOne({ _id: partido, fecha: new Date('2026-05-01') });
  await c('planillaequipos').insertOne({ _id: planilla, partido, equipo, tipoDuenio: 'equipo' });
  await c('planillapresentes').insertOne({ _id: presente, planilla, jugador });
  await c('planillasets').insertOne({ _id: set, planilla, numeroSet: 1 });
  await c('planillaestadisticas').insertOne({ planilla, planillaSet: set, planillaPresente: presente, ...n(4) });
  const [f] = await filas();
  expect(f).toMatchObject({ fuente: 'planilla', equipo: { nombre: 'Lynch' }, sets: [{ numero: 1, hits: 4 }] });
});

it('LoD: marcador desde su lado, lo que sumó, sus lobbies, y sin rankings de competencias borradas', async () => {
  const [partido, borrada, lobby] = Array.from({ length: 3 }, id);
  await c('partidos').insertOne({
    _id: partido, fecha: new Date('2026-05-01'), estado: 'finalizado', isRanked: true, marcadorLocal: 1, marcadorVisitante: 3,
    rankedMeta: { teamColors: { local: 'rojo', visitante: 'azul' } },
  });
  await c('matchteams').insertOne({ partidoId: partido, color: 'azul', players: [jugador] });
  await c('matchplayers').insertOne({ partidoId: partido, playerId: jugador, competenciaId: null, temporadaId: null, delta: 12, outcome: 'win' });
  await c('playerratings').insertMany([
    { playerId: jugador, competenciaId: null, temporadaId: null, modalidad: 'Foam', rating: 1512, matchesPlayed: 1 },
    { playerId: jugador, competenciaId: borrada, temporadaId: null, modalidad: 'Foam', rating: 1600, matchesPlayed: 4 },
  ]);
  await c('lobbies').insertMany([
    { _id: lobby, title: 'Sábado', status: 'open', scheduledDate: new Date('2026-06-01'), players: [{ player: jugador }] },
    { title: 'Ajeno', status: 'open', scheduledDate: new Date('2026-06-01'), players: [{ player: id() }] },
  ]);
  const lod = await obtenerLodDeJugador(String(jugador));
  expect(lod.partidos).toMatchObject([{ marcadorPropio: 3, marcadorRival: 1, delta: 12, resultado: 'win' }]);
  expect(lod.rankings).toMatchObject([{ competencia: null, rating: 1512 }]);
  expect(lod.lobbies.map((l) => l.titulo)).toEqual(['Sábado']);
});
