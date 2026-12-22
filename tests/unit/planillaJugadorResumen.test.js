import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { resumenJugador } from '../../src/services/planillaJugadorService.js';

/**
 * Regresión: una convocatoria a un partido borrado (partido: null) con estadísticas cargadas
 * hacía que `oficialesPorPartido` guardara la clave 'null' y `Partido.find({ _id: { $in } })`
 * tirara CastError → 500 en GET /api/planillas-jugador/resumen. Un jugador sin planillas tiene
 * que volver con lista vacía, nunca con error.
 */
let mongo;
const { Types } = mongoose;
const c = (nombre) => mongoose.connection.collection(nombre);
const usuario = { uid: 'u1', rol: 'user' };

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

describe('resumenJugador', () => {
  it('jugador sin planillas ni convocatorias devuelve lista vacía', async () => {
    const jugador = new Types.ObjectId();
    await c('jugadors').insertOne({ _id: jugador, userId: 'u1', administradores: [], nombre: 'X' });

    const r = await resumenJugador(String(jugador), usuario);

    expect(r).toEqual({ status: 200, data: [] });
  });

  it('convocatoria a un partido borrado con estadísticas no rompe el resumen', async () => {
    const jugador = new Types.ObjectId();
    const convocatoria = new Types.ObjectId();
    await c('jugadors').insertOne({ _id: jugador, userId: 'u1', administradores: [], nombre: 'X' });
    await c('jugadorpartidos').insertOne({ _id: convocatoria, jugador, equipo: new Types.ObjectId(), partido: null });
    await c('estadisticasjugadorsets').insertOne({
      jugadorPartido: convocatoria,
      estadoPublicacion: 'publicada',
      throws: 2,
      hits: 1,
      outs: 0,
      catches: 0,
    });

    const r = await resumenJugador(String(jugador), usuario);

    expect(r.status).toBe(200);
    expect(r.data).toEqual([]);
  });

  it('partido de fase sin equipoLocal/equipoVisitante: el nombre sale de la participación, no de "Local vs Visitante"', async () => {
    const jugador = new Types.ObjectId();
    const partido = new Types.ObjectId();
    const eqLocal = new Types.ObjectId();
    const eqVisitante = new Types.ObjectId();
    const ptLocal = new Types.ObjectId();
    const ptVisitante = new Types.ObjectId();
    const pfLocal = new Types.ObjectId();
    const pfVisitante = new Types.ObjectId();
    const convocatoria = new Types.ObjectId();
    await c('jugadors').insertOne({ _id: jugador, userId: 'u1', administradores: [], nombre: 'X' });
    await c('equipos').insertMany([{ _id: eqLocal, nombre: 'Osos' }, { _id: eqVisitante, nombre: 'Lobos' }]);
    await c('participaciontemporadas').insertMany([
      { _id: ptLocal, equipo: eqLocal },
      { _id: ptVisitante, equipo: eqVisitante },
    ]);
    await c('participacionfases').insertMany([
      { _id: pfLocal, participacionTemporada: ptLocal },
      { _id: pfVisitante, participacionTemporada: ptVisitante },
    ]);
    await c('partidos').insertOne({
      _id: partido,
      fecha: new Date('2026-06-15'),
      estado: 'finalizado',
      competencia: new Types.ObjectId(),
      participacionFaseLocal: pfLocal,
      participacionFaseVisitante: pfVisitante,
      modoEstadisticas: 'set',
    });
    await c('jugadorpartidos').insertOne({ _id: convocatoria, jugador, equipo: eqLocal, partido });
    await c('estadisticasjugadorsets').insertOne({
      jugadorPartido: convocatoria,
      estadoPublicacion: 'publicada',
      throws: 4,
      hits: 2,
      outs: 0,
      catches: 0,
    });

    const r = await resumenJugador(String(jugador), usuario);

    expect(r.status).toBe(200);
    expect(r.data).toHaveLength(1);
    expect(r.data[0].partido.nombre).toBe('Osos vs Lobos');
    expect(r.data[0].partido.participacionFaseLocal).toBeUndefined();
    expect(JSON.stringify(r.data)).not.toContain('Local vs Visitante');
  });
});
