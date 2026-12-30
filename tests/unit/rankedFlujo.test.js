import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// El "token" de prueba es "uid" o "uid:admin". El resto (permisos, hooks, base) es real.
jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, res, next) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({});
    const [uid, rol] = token.split(':');
    req.user = { uid, rol: rol || 'usuario' };
    return next();
  },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({
  cargarRolDesdeBD: (_req, _res, next) => next(),
}));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const oid = () => new mongoose.Types.ObjectId();
let mongo;
let app;
const M = {};

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const modelos = {
    Partido: 'Partido/Partido', MatchTeam: 'Partido/MatchTeam', MatchPlayer: 'Partido/MatchPlayer', SetPartido: 'Partido/SetPartido',
    PlayerRating: 'Jugador/PlayerRating', RatingPeriodo: 'Jugador/RatingPeriodo', Lobby: 'Plaza/Lobby',
    Competencia: 'Competencia/Competencia', Temporada: 'Competencia/Temporada', Fase: 'Competencia/Fase',
    Pf: 'Equipo/ParticipacionFase', Pt: 'Equipo/ParticipacionTemporada', EquipoPartido: 'Equipo/EquipoPartido', JugadorPartido: 'Jugador/JugadorPartido', Equipo: 'Equipo/Equipo',
  };
  for (const [nombre, ruta] of Object.entries(modelos)) M[nombre] = await cargar(`models/${ruta}.js`);
  await cargar('models/Sede/Sede.js');
  await cargar('models/Usuario.js');
  app = express();
  app.use(express.json());
  app.use('/ranked', await cargar('routes/ranked.js'));
  app.use('/partidos', await cargar('routes/partidos.js'));
  app.use('/jugadores', await cargar('routes/Jugadores/jugadores.js'));
  app.use('/plaza', await cargar('routes/Plaza/plaza.js'));
  await Promise.all(Object.values(M).map((m) => m.syncIndexes()));
}, 60000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
});

// Los partidos de prueba son de 2027: el reloj arranca en febrero de ese año, sin importar cuándo se
// corran los tests, para que Q1 sea la temporada en curso. `irA` lo adelanta o lo atrasa.
const FechaReal = Date;
const irA = (iso) => {
  const corrimiento = FechaReal.parse(iso) - FechaReal.now();
  const ahora = () => FechaReal.now() + corrimiento;
  // Devuelve fechas reales: Mongoose y BSON las reconocen por su constructor.
  globalThis.Date = new Proxy(FechaReal, {
    construct: (D, args) => new D(...(args.length ? args : [ahora()])),
    get: (D, prop) => (prop === 'now' ? ahora : Reflect.get(D, prop)),
  });
};
beforeEach(() => irA('2027-02-15T12:00:00Z'));
afterAll(() => { globalThis.Date = FechaReal; });

const ADMIN = 'root:admin';
const SCOPE = { modalidad: 'Foam', categoria: 'Libre' };
const pedir = (metodo, ruta, user, body) => {
  const r = request(app)[metodo](ruta).set('Authorization', user);
  return body === undefined ? r : r.send(body);
};

// Se insertan directo: acá importa el ranking, no las validaciones de alta.
async function crearCompetencia({ duenio = 'org', verificada = true, rankedEnabled = true } = {}) {
  const organizacion = oid();
  await mongoose.connection.collection(mongoose.model('Organizacion').collection.name)
    .insertOne({ _id: organizacion, nombre: 'Org', verificada, administradores: [duenio], creadoPor: duenio });
  const _id = oid();
  await M.Competencia.collection.insertOne({
    _id, nombre: 'Liga', organizacion, creadoPor: duenio, administradores: [duenio], rankedEnabled, ...SCOPE,
  });
  const temporada = await M.Temporada.create({ competencia: _id, nombre: '2027', creadoPor: duenio });
  return { id: String(_id), temporadaId: String(temporada._id) };
}

const crearJugadores = (ids) => mongoose.model('Jugador').collection.bulkWrite(ids.map((_id) => ({
  updateOne: { filter: { _id }, update: { $setOnInsert: { nombre: `J${String(_id).slice(-4)}`, creadoPor: 'org' } }, upsert: true },
})));
const sets = (...ganadores) => ganadores.map((winner, i) => ({ winner, time: (i + 1) * 60000 }));
async function jugar(comp, { ganadores = ['local'], rojo = [oid(), oid()], azul = [oid(), oid()], fecha = '2027-02-10T18:00:00Z', ...extra } = {}) {
  await crearJugadores([...rojo, ...azul]);
  const alta = await pedir('post', '/ranked/match', 'org', {
    competenciaId: comp.id, temporadaId: comp.temporadaId, ...SCOPE, fecha, rojoPlayers: rojo, azulPlayers: azul,
  });
  expect(alta.status).toBe(201);
  const id = alta.body.partidoId;
  const fin = await pedir('post', `/ranked/match/${id}/finalize`, 'org', { sets: sets(...ganadores), ...extra });
  expect(fin.status).toBe(200);
  return { id, rojo, azul };
}
const rating = async (playerId, competenciaId = null, temporadaId = null) =>
  M.PlayerRating.findOne({ playerId, competenciaId, temporadaId }).lean();

test('el autor del partido y de sus sets sale de la sesión, no de lo que mande la app', async () => {
  const comp = await crearCompetencia();
  const [r, a] = [oid(), oid()];
  await crearJugadores([r, a]);
  const alta = await pedir('post', '/ranked/match', 'org', {
    competenciaId: comp.id, temporadaId: comp.temporadaId, ...SCOPE, fecha: '2027-02-10T18:00:00Z', rojoPlayers: [r], azulPlayers: [a], creadoPor: 'otra@persona.com',
  });
  const id = alta.body.partidoId;
  const fin = await pedir('post', `/ranked/match/${id}/finalize`, 'org', { sets: sets('local'), creadoPor: 'otra@persona.com' });
  expect(fin.status).toBe(200);
  expect((await M.Partido.findById(id).lean()).creadoPor).toBe('org');
  for (const m of [M.SetPartido, M.JugadorPartido]) expect(await m.distinct('creadoPor', { partido: id })).toEqual(['org']);
});

describe('aplicar y revertir', () => {
  test('suma en el global, la competencia y sus cuartos, una sola vez', async () => {
    const comp = await crearCompetencia();
    const { id, rojo, azul } = await jugar(comp);
    expect(await rating(rojo[0], comp.id, comp.temporadaId)).toBeNull(); // la temporada del torneo no rankea
    for (const nivel of [[], [comp.id]]) {
      expect(await rating(rojo[0], ...nivel)).toMatchObject({ rating: 1516, matchesPlayed: 1, wins: 1 });
      expect(await rating(azul[0], ...nivel)).toMatchObject({ rating: 1484, matchesPlayed: 1, losses: 1 });
    }
    expect(await M.RatingPeriodo.find({ playerId: rojo[0] }).lean()).toEqual([
      expect.objectContaining({ periodo: '2027-Q1', rating: 1516, matchesPlayed: 1 }),
      expect.objectContaining({ periodo: '2027-Q1', rating: 1516, matchesPlayed: 1 }),
    ]);

    await (await M.Partido.findById(id)).save();
    expect(await rating(rojo[0])).toMatchObject({ rating: 1516, matchesPlayed: 1 });
  });

  test('dos aplicaciones simultáneas no suman dos veces', async () => {
    const { applyRankedResult, applyRankedPeriodo } = await import('../../src/services/ratingService.js');
    const [partidoId, r, a] = [oid(), oid(), oid()];
    await M.MatchTeam.create([{ partidoId, color: 'rojo', players: [r] }, { partidoId, color: 'azul', players: [a] }]);
    const datos = { partidoId, ...SCOPE, result: 'rojo', fecha: new Date('2027-02-01') };
    await Promise.all([1, 2, 3].flatMap(() => [applyRankedResult(datos), applyRankedPeriodo(datos)]));
    // El promedio rival puede leerse a mitad de la otra llamada: importa que cuente un partido.
    for (const doc of [await rating(r), await M.RatingPeriodo.findOne({ playerId: r }).lean()]) {
      expect(doc).toMatchObject({ matchesPlayed: 1, wins: 1 });
      expect(Math.abs(doc.rating - 1516)).toBeLessThan(2);
    }
  });

  test('una aplicación cortada a la mitad se completa al reintentar', async () => {
    const { applyRankedResult } = await import('../../src/services/ratingService.js');
    const [partidoId, r, a] = [oid(), oid(), oid()];
    await M.MatchTeam.create([{ partidoId, color: 'rojo', players: [r] }, { partidoId, color: 'azul', players: [a] }]);
    const datos = { partidoId, ...SCOPE, result: 'rojo' };
    await applyRankedResult(datos);
    await M.MatchPlayer.deleteOne({ partidoId, playerId: a });
    await M.PlayerRating.deleteOne({ playerId: a });
    await applyRankedResult(datos);
    expect((await rating(r)).rating).toBe(1516);
    expect((await rating(a)).rating).toBe(1484);
  });

  test('organización sin verificar no suma al global', async () => {
    const comp = await crearCompetencia({ verificada: false });
    const { rojo } = await jugar(comp);
    expect(await rating(rojo[0])).toBeNull();
    expect((await rating(rojo[0], comp.id)).rating).toBe(1516);
  });

  test('el AFK pierde aunque su equipo gane', async () => {
    const comp = await crearCompetencia();
    const rojo = [oid(), oid()];
    await jugar(comp, { rojo, afkPlayers: [rojo[1]] });
    expect(await rating(rojo[0])).toMatchObject({ rating: 1516, wins: 1 });
    expect(await rating(rojo[1])).toMatchObject({ rating: 1468, losses: 1 });
  });

  test('corregir el ganador rehace el rating', async () => {
    const comp = await crearCompetencia();
    const { id, rojo, azul } = await jugar(comp);
    const r = await pedir('put', `/partidos/${id}`, 'org', { marcadorModificadoManualmente: true, marcadorLocal: 0, marcadorVisitante: 3 });
    expect(r.status).toBe(200);
    expect(await rating(rojo[0], comp.id)).toMatchObject({ rating: 1484, matchesPlayed: 1, wins: 0, losses: 1 });
    expect(await rating(azul[0])).toMatchObject({ rating: 1516, matchesPlayed: 1 });
    expect(await M.RatingPeriodo.findOne({ playerId: azul[0], competenciaId: null }).lean()).toMatchObject({ rating: 1516, matchesPlayed: 1 });
  });

  test('borrar el partido devuelve los ratings', async () => {
    const comp = await crearCompetencia();
    const { id, rojo } = await jugar(comp);
    expect((await pedir('delete', `/partidos/${id}`, ADMIN)).status).toBe(200);
    expect(await rating(rojo[0])).toMatchObject({ rating: 1500, matchesPlayed: 0, wins: 0 });
    expect(await M.RatingPeriodo.findOne({ playerId: rojo[0] }).lean()).toMatchObject({ rating: 1500, matchesPlayed: 0, partidos: [] });
  });

  test('revertir conserva los equipos y se puede volver a finalizar sin mandarlos', async () => {
    const comp = await crearCompetencia();
    const { id, rojo } = await jugar(comp);
    expect((await pedir('post', `/ranked/match/${id}/revert`, 'org')).status).toBe(200);
    expect((await rating(rojo[0])).rating).toBe(1500);
    expect((await pedir('post', `/ranked/match/${id}/finalize`, 'org', {})).status).toBe(200);
    expect(await rating(rojo[0])).toMatchObject({ rating: 1516, matchesPlayed: 1 });
  });
});

describe('finalize', () => {
  test('un empate en playoff se rechaza sin tocar lo ya aplicado', async () => {
    const comp = await crearCompetencia();
    const { id, rojo } = await jugar(comp);
    const fase = oid();
    await M.Fase.collection.insertOne({ _id: fase, nombre: 'Final', tipo: 'playoff', temporada: new mongoose.Types.ObjectId(comp.temporadaId) });
    await M.Partido.updateOne({ _id: id }, { $set: { fase } });
    const r = await pedir('post', `/ranked/match/${id}/finalize`, 'org', { sets: sets('local', 'visitante') });
    expect(r.status).toBe(400);
    expect(await rating(rojo[0])).toMatchObject({ rating: 1516, matchesPlayed: 1 });
    expect(await M.SetPartido.countDocuments({ partido: id })).toBe(1);
    expect((await M.Partido.findById(id).lean()).rankedMeta.applied).toBe(true);
  });

  test('conserva el _id de los sets, aunque se borre uno del medio', async () => {
    const comp = await crearCompetencia();
    const { id } = await jugar(comp, { ganadores: ['local', 'visitante', 'local'] });
    const antes = await M.SetPartido.find({ partido: id }).sort('numeroSet').lean();
    const envio = [antes[0], antes[2]].map((s, i) => ({ _id: s._id, winner: s.ganadorSet, time: (i + 1) * 50000 }));
    expect((await pedir('post', `/ranked/match/${id}/finalize`, 'org', { sets: envio })).status).toBe(200);
    const despues = await M.SetPartido.find({ partido: id }).sort('numeroSet').lean();
    expect(despues.map((s) => String(s._id))).toEqual([String(antes[0]._id), String(antes[2]._id)]);
    expect(despues.map((s) => [s.numeroSet, s.duracionReal])).toEqual([[1, 50], [2, 50]]);
  });

  test('un tiempo sin medir no pisa la duración guardada', async () => {
    const comp = await crearCompetencia();
    const { id } = await jugar(comp);
    await pedir('post', `/ranked/match/${id}/finalize`, 'org', { sets: [{ winner: 'local', time: 0 }] });
    expect((await M.SetPartido.findOne({ partido: id }).lean()).duracionReal).toBe(60);
  });
});

describe('permisos', () => {
  test('no se borra el rating de otra competencia ni el global autorizando con la propia', async () => {
    const victima = await crearCompetencia({ duenio: 'org' });
    const propia = await crearCompetencia({ duenio: 'atacante' });
    const { rojo } = await jugar(victima);
    const q = 'modalidad=Foam&categoria=Libre';
    const base = `/ranked/players/${rojo[0]}`;
    expect((await pedir('delete', `${base}/rating?competition=${victima.id}&${q}`, 'atacante', { competenciaId: propia.id })).status).toBe(403);
    expect((await pedir('delete', `${base}/rating?${q}`, 'atacante', { competenciaId: propia.id })).status).toBe(403);
    expect((await pedir('post', `/ranked/players/bulk-delete-rating?competenciaId=${propia.id}`, 'atacante', { playerIds: rojo, ...SCOPE })).status).toBe(403);
    expect((await pedir('post', `${base}/recalculate`, 'atacante', { competenciaId: propia.id, competition: victima.id, ...SCOPE })).status).toBe(400);
    expect(await rating(rojo[0])).not.toBeNull();
    expect(await rating(rojo[0], victima.id)).not.toBeNull();
    expect((await pedir('delete', `${base}/rating?competition=${victima.id}&${q}`, 'org')).body.deletedRating).toBe(1);
  });

  test('no se lleva un partido a la competencia de otro ni se lo deja sin competencia', async () => {
    const propia = await crearCompetencia({ verificada: false });
    const ajena = await crearCompetencia({ duenio: 'otro' });
    const alta = await pedir('post', '/ranked/match', 'org', { competenciaId: propia.id, ...SCOPE, rojoPlayers: [oid()], azulPlayers: [oid()] });
    const url = `/partidos/${alta.body.partidoId}`;
    expect((await pedir('put', url, 'org', { competencia: ajena.id, estado: 'finalizado' })).status).toBe(403);
    expect((await pedir('put', url, 'org', { competencia: null })).status).toBe(403);
    expect((await pedir('put', url, 'org', { competencia: propia.id, nombrePartido: 'x' })).status).toBe(200);
  });

  test('exige ranking activado, temporada propia, y no acepta campos del servidor en meta', async () => {
    const comp = await crearCompetencia();
    const otra = await crearCompetencia();
    const apagada = await crearCompetencia({ rankedEnabled: false });
    const alta = (body) => pedir('post', '/ranked/match', 'org', { ...SCOPE, ...body });
    expect((await alta({ competenciaId: apagada.id })).status).toBe(409);
    expect((await alta({ competenciaId: comp.id, temporadaId: otra.temporadaId })).status).toBe(400);
    const ok = await alta({ competenciaId: comp.id, meta: { applied: true, setDuration: 120, useSuddenDeath: false } });
    const { rankedMeta } = await M.Partido.findById(ok.body.partidoId).lean();
    expect(rankedMeta).toMatchObject({ applied: false, setDuration: 120, useSuddenDeath: false });
  });
});

describe('herramientas de ranking', () => {
  const deCuarto = (playerId, competenciaId) => M.RatingPeriodo.findOne({ playerId, competenciaId }).lean();

  test('resetear el histórico no toca la temporada ni al revés, y guardar un partido no lo revive', async () => {
    const comp = await crearCompetencia();
    const { id, rojo } = await jugar(comp);
    expect((await pedir('post', '/ranked/reset-scope', 'org', { competenciaId: comp.id, ...SCOPE })).status).toBe(200);
    expect(await rating(rojo[0], comp.id)).toBeNull();
    expect((await deCuarto(rojo[0], comp.id)).rating).toBe(1516);
    expect((await pedir('post', '/ranked/reset-scope', 'org', { competenciaId: comp.id, temporadaId: '2027-Q1', ...SCOPE })).status).toBe(200);
    expect(await deCuarto(rojo[0], comp.id)).toBeNull();
    expect((await rating(rojo[0])).rating).toBe(1516);
    await (await M.Partido.findById(id)).save();
    expect(await rating(rojo[0], comp.id)).toBeNull();
  });

  test('recalcular el histórico o una temporada no crea jugadores sin partidos', async () => {
    const comp = await crearCompetencia();
    const { rojo } = await jugar(comp);
    await pedir('post', '/ranked/match', 'org', { competenciaId: comp.id, ...SCOPE, rojoPlayers: [oid()], azulPlayers: [oid()] });
    await M.PlayerRating.updateMany({}, { $set: { rating: 9999 } });
    await M.RatingPeriodo.updateMany({}, { $set: { rating: 9999 } });
    for (const temporadaId of [undefined, '2027-Q1']) {
      const r = await pedir('post', '/ranked/recalculate-scope', 'org', { competenciaId: comp.id, temporadaId, ...SCOPE });
      expect(r.body.updatedCount).toBe(4);
    }
    expect((await rating(rojo[0], comp.id)).rating).toBe(1516);
    expect((await deCuarto(rojo[0], comp.id)).rating).toBe(1516);
    expect((await deCuarto(rojo[0], null)).rating).toBe(9999);
  });

  test('sacar a un jugador de un partido lo descuenta del histórico y de la temporada', async () => {
    const comp = await crearCompetencia();
    const { id, rojo } = await jugar(comp);
    const fila = await M.MatchPlayer.findOne({ partidoId: id, playerId: rojo[0], competenciaId: comp.id });
    expect((await pedir('delete', `/ranked/match-player/${fila._id}`, 'org')).status).toBe(200);
    expect(await rating(rojo[0], comp.id)).toBeNull();
    expect(await deCuarto(rojo[0], comp.id)).toBeNull();
    expect((await deCuarto(rojo[0], null)).rating).toBe(1516);
    expect((await M.Partido.findById(id).lean()).ratingDeltas).toHaveLength(3);
  });

  test('mark-ranked aplica un partido ya finalizado', async () => {
    const comp = await crearCompetencia();
    const [local, visitante, j1, j2] = [oid(), oid(), oid(), oid()];
    const p = await M.Partido.create({
      competencia: comp.id, ...SCOPE, fecha: new Date('2027-02-01'), equipoLocal: local, equipoVisitante: visitante, creadoPor: 'org',
      estado: 'finalizado', marcadorModificadoManualmente: true, marcadorLocal: 2, marcadorVisitante: 1,
    });
    await M.JugadorPartido.collection.insertMany([
      { partido: p._id, jugador: j1, equipo: local, estado: 'aceptado', rol: 'jugador' },
      { partido: p._id, jugador: j2, equipo: visitante, estado: 'aceptado', rol: 'jugador' },
    ]);
    expect((await pedir('post', `/ranked/match/${p._id}/mark-ranked`, 'org')).status).toBe(200);
    expect(await rating(j1, comp.id)).toMatchObject({ rating: 1516, matchesPlayed: 1 });
  });
});

describe('cuartos', () => {
  test('cada cuarto arranca a mitad de camino hacia 1500 y se puede consultar', async () => {
    const comp = await crearCompetencia();
    const [rojo, azul] = [[oid()], [oid()]];
    await jugar(comp, { rojo, azul, fecha: '2027-03-31T23:00:00Z' });
    await jugar(comp, { rojo, azul, fecha: '2027-04-01T01:00:00Z' }); // en Argentina sigue siendo 31 de marzo
    await jugar(comp, { rojo, azul, fecha: '2027-05-10T18:00:00Z' });
    const q1 = await M.RatingPeriodo.findOne({ playerId: rojo[0], competenciaId: comp.id, periodo: '2027-Q1' }).lean();
    const q2 = await M.RatingPeriodo.findOne({ playerId: rojo[0], competenciaId: comp.id, periodo: '2027-Q2' }).lean();
    expect(q1.matchesPlayed).toBe(2);
    expect(q2.ratingInicial).toBeCloseTo(1500 + (q1.rating - 1500) / 2, 1);
    expect(q2.matchesPlayed).toBe(1);

    const periodos = await request(app).get(`/ranked/periods?competition=${comp.id}`);
    expect(periodos.body.items.map((p) => [p._id, p.nombre])).toEqual([['2027-Q1', 'Q1 2027'], ['2027-Q2', 'Q2 2027']]);
    expect(periodos.body.items[0]).toMatchObject({ fechaInicio: '2027-01-01T03:00:00.000Z', fechaFin: '2027-04-01T02:59:59.999Z' });

    const enQ1 = `competition=${comp.id}&season=2027-Q1&modalidad=Foam&categoria=Libre`;
    const detalle = (await request(app).get(`/ranked/players/${rojo[0]}/detail?${enQ1}`)).body;
    expect(detalle.rating.rating).toBe(q1.rating);
    expect(detalle.history).toHaveLength(2);
    expect(detalle.history[0].postRating).toBe(q1.rating);
    expect(detalle.history[1].preRating).toBe(1500);
    expect((await request(app).get(`/ranked/players/${azul[0]}/rank-context?${enQ1}`)).body.rank).toBe(2);
    const partidos = await request(app).get(`/partidos?competencia=${comp.id}&temporadaId=2027-Q1`);
    expect(partidos.body).toMatchObject({ total: 2 });

    const tabla = await request(app).get('/ranked/leaderboard?season=2027-Q1&modalidad=Foam&categoria=Libre&minMatches=1');
    expect(tabla.body.items.map((i) => i.rating)).toEqual([q1.rating, 3000 - q1.rating]);
    expect((await request(app).get('/ranked/leaderboard?season=2027-Q5')).status).toBe(400);

    const foto = () => M.RatingPeriodo.find({}).sort({ playerId: 1, competenciaId: 1, periodo: 1 }).select('-_id -createdAt -updatedAt').lean();
    const antes = await foto();
    expect((await pedir('post', '/ranked/recalculate-periods', 'org')).status).toBe(403);
    expect((await pedir('post', '/ranked/recalculate-periods', ADMIN)).status).toBe(200);
    expect(await foto()).toEqual(antes);
  });

  test('no deja correr dos recálculos a la vez, y se libera al terminar', async () => {
    const comp = await crearCompetencia();
    const { rojo } = await jugar(comp);
    const respuestas = await Promise.all([
      pedir('post', '/ranked/recalculate-periods', ADMIN),
      pedir('post', '/ranked/recalculate-periods', ADMIN),
      pedir('post', '/ranked/recalculate-global', ADMIN),
      pedir('post', '/ranked/recalculate-scope', 'org', { competenciaId: comp.id, temporadaId: '2027-Q1', ...SCOPE }),
    ]);
    expect(respuestas.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    expect(respuestas.find((r) => r.status === 409).body.message).toMatch(/en curso/);
    expect((await pedir('get', '/ranked/recalculate-status', 'org')).status).toBe(403);

    expect((await pedir('post', '/ranked/recalculate-periods', ADMIN)).status).toBe(200);
    expect((await M.RatingPeriodo.findOne({ playerId: rojo[0], competenciaId: comp.id }).lean()).matchesPlayed).toBe(1);
    expect((await pedir('get', '/ranked/recalculate-status', ADMIN)).body).toMatchObject({
      enCurso: null, ultimo: { tipo: 'temporadas', ok: true, data: { totalMatches: 1, totalProcessed: 1, errores: 0 } },
    });
  });

  test('si un recálculo falla, el siguiente puede correr', async () => {
    const falla = jest.spyOn(M.RatingPeriodo, 'deleteMany').mockRejectedValueOnce(new Error('sin conexión'));
    const consola = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect((await pedir('post', '/ranked/recalculate-periods', ADMIN)).status).toBe(500);
    falla.mockRestore();
    consola.mockRestore();
    expect((await pedir('post', '/ranked/recalculate-periods', ADMIN)).status).toBe(200);
  });
});

describe('temporadas anteriores a los cuartos', () => {
  const Q4 = 'season=2026-Q4&modalidad=Foam&categoria=Libre';
  const cerrar = async (comp, extra = {}) => {
    const temporadaId = (await M.Temporada.create({ competencia: comp.id, nombre: 'Temporada 4', fechaInicio: '2026-10-02T03:00:00Z', creadoPor: 'org' }))._id;
    const [rojo, azul] = [[oid()], [oid()]];
    await crearJugadores([...rojo, ...azul]);
    const scope = { competenciaId: comp.id, temporadaId, matchesPlayed: 9, ...SCOPE };
    await M.PlayerRating.create([{ playerId: rojo[0], rating: 1700, wins: 9, ...scope }, { playerId: azul[0], rating: 1400, losses: 9, ...scope }]);
    return { temporadaId, rojo, azul, ...extra };
  };
  const tabla = async (comp) => (await request(app).get(`/ranked/leaderboard?competition=${comp.id}&${Q4}`)).body.items.map((i) => [String(i._id), i.rating]);

  test('se ve la tabla original aunque haya otra recalculada, y el cuarto siguiente arranca desde ella', async () => {
    const comp = await crearCompetencia();
    const { rojo, azul } = await cerrar(comp);
    await M.RatingPeriodo.create({ playerId: azul[0], competenciaId: comp.id, periodo: '2026-Q4', rating: 1900, matchesPlayed: 9, ...SCOPE });
    const antes = await tabla(comp);
    expect(antes.map(([, r]) => r)).toEqual([1700, 1400]);
    const { items } = (await request(app).get(`/ranked/periods?competition=${comp.id}`)).body;
    expect(items.map((p) => [p._id, p.nombre])).toEqual([['2026-Q4', 'Temporada 4 · Q4 2026']]);
    expect((await request(app).get(`/ranked/players/${rojo[0]}/detail?competition=${comp.id}&${Q4}`)).body.rating.rating).toBe(1700);

    await jugar(comp, { rojo, azul, fecha: '2027-01-10T18:00:00Z' });
    const inicial = async (p) => (await M.RatingPeriodo.findOne({ playerId: p, competenciaId: comp.id, periodo: '2027-Q1' }).lean()).ratingInicial;
    expect([await inicial(rojo[0]), await inicial(azul[0])]).toEqual([1600, 1450]);
    expect(await tabla(comp)).toEqual(antes);
  });

  test('ningún recálculo ni herramienta cambia una tabla terminada', async () => {
    const comp = await crearCompetencia();
    const { temporadaId, rojo, azul } = await cerrar(comp);
    await jugar(comp, { rojo, azul, fecha: '2027-01-10T18:00:00Z' });
    const global = { playerId: rojo[0], competenciaId: null, periodo: '2026-Q3' };
    await M.RatingPeriodo.create({ ...global, rating: 1777, matchesPlayed: 3, ...SCOPE });
    const antes = await tabla(comp);
    expect((await pedir('post', '/ranked/recalculate-periods', ADMIN)).status).toBe(200);
    expect((await M.RatingPeriodo.findOne(global).lean()).rating).toBe(1777);
    for (const temporada of ['2026-Q4', String(temporadaId)]) {
      const cuerpo = { competenciaId: comp.id, temporadaId: temporada, ...SCOPE };
      for (const ruta of ['reset-scope', 'recalculate-scope', 'cleanup-ghosts', `players/${rojo[0]}/recalculate`]) {
        expect([ruta, (await pedir('post', `/ranked/${ruta}`, 'org', cuerpo)).status]).toEqual([ruta, 409]);
      }
      expect((await pedir('post', '/ranked/players/bulk-delete-rating', 'org', { ...cuerpo, playerIds: rojo })).status).toBe(409);
      expect((await pedir('delete', `/ranked/players/${rojo[0]}/rating?competenciaId=${comp.id}&season=${temporada}&modalidad=Foam&categoria=Libre`, 'org')).status).toBe(409);
    }
    expect(await tabla(comp)).toEqual(antes);
  });

  test('un partido de 2026 suma a la tabla de su Temporada, y revertirlo la deja como estaba', async () => {
    const comp = await crearCompetencia();
    irA('2026-12-29T22:00:00Z');
    const { rojo, azul } = await cerrar(comp);
    const antes = await tabla(comp);
    const { id } = await jugar(comp, { rojo, azul, fecha: '2026-12-29T18:00:00Z' });
    expect((await tabla(comp))[0][1]).toBeGreaterThan(1700);
    expect(await M.RatingPeriodo.countDocuments({ competenciaId: comp.id })).toBe(0);
    await (await import('../../src/services/ratingService.js')).revertRankedResult(id);
    expect(await tabla(comp)).toEqual(antes);
  });

  test('corregir, borrar o cargar tarde un partido viejo cambia el histórico pero no la temporada terminada', async () => {
    const comp = await crearCompetencia();
    irA('2026-12-29T22:00:00Z');
    const { rojo, azul } = await cerrar(comp);
    const viejo = { rojo, azul, fecha: '2026-12-29T18:00:00Z' };
    const uno = await jugar(comp, viejo);
    const dos = await jugar(comp, viejo);
    const foto = async () => [await tabla(comp), await M.RatingPeriodo.find({ periodo: '2026-Q4', matchesPlayed: { $gt: 0 } }).sort({ _id: 1 }).select('playerId rating matchesPlayed partidos').lean()];
    const antes = await foto();
    expect(antes[1]).toHaveLength(2); // el global de ese cuarto

    irA('2027-01-05T12:00:00Z');
    const historico = async () => (await rating(rojo[0], comp.id)).rating;
    const conDos = await historico();
    const correccion = await pedir('put', `/partidos/${uno.id}`, 'org', { marcadorModificadoManualmente: true, marcadorLocal: 0, marcadorVisitante: 3 });
    expect(correccion.status).toBe(200);
    const corregido = await historico();
    expect(corregido).toBeLessThan(conDos);
    // Volver a guardarlo no lo aplica de nuevo.
    await (await M.Partido.findById(uno.id)).save();
    expect(await historico()).toBe(corregido);
    expect((await rating(rojo[0], comp.id)).matchesPlayed).toBe(2);
    expect(await foto()).toEqual(antes);

    const fila = await M.MatchPlayer.findOne({ partidoId: uno.id, playerId: rojo[0], temporadaId: { $ne: null } }).lean();
    expect((await pedir('delete', `/ranked/match-player/${fila._id}`, 'org')).status).toBe(409);
    const suelta = await M.MatchPlayer.findOne({ partidoId: uno.id, playerId: rojo[0], competenciaId: null }).lean();
    expect((await pedir('delete', `/ranked/match-player/${suelta._id}`, ADMIN)).status).toBe(200);
    expect((await pedir('delete', `/partidos/${dos.id}`, ADMIN)).status).toBe(200);
    expect((await rating(rojo[0], comp.id)).matchesPlayed).toBe(1);
    await jugar(comp, viejo);
    expect((await rating(rojo[0], comp.id)).matchesPlayed).toBe(2);
    expect(await foto()).toEqual(antes);
  });

  test('un partido de la última noche entra si se carga dentro de las 24 horas', async () => {
    const comp = await crearCompetencia();
    const { rojo, azul } = await cerrar(comp);
    const antes = await tabla(comp);
    irA('2027-01-01T12:00:00Z');
    await jugar(comp, { rojo, azul, fecha: '2027-01-01T01:00:00Z' }); // 31 de diciembre a las 22 en Argentina
    expect((await tabla(comp))[0][1]).toBeGreaterThan(antes[0][1]);
  });
});

test('un jugador que ya no existe no aparece ni ocupa un puesto, y uno con partidos ranked no se puede borrar', async () => {
  const comp = await crearCompetencia();
  const [rojo, azul] = [[oid()], [oid()]];
  await jugar(comp, { rojo, azul });
  const Jugador = mongoose.model('Jugador');
  await Jugador.collection.updateOne({ _id: azul[0] }, { $set: { nombre: 'Azul' } });
  await Jugador.collection.deleteOne({ _id: rojo[0] }); // ganó, pero ya no existe
  for (const donde of ['', '&season=2027-Q1', `&competition=${comp.id}`]) {
    const filtro = `modalidad=Foam&categoria=Libre${donde}`;
    const { items } = (await request(app).get(`/ranked/leaderboard?${filtro}`)).body;
    expect(items.map((i) => i.playerName)).toEqual(['Azul']);
    expect((await request(app).get(`/ranked/players/${azul[0]}/rank-context?${filtro}`)).body.rank).toBe(1);
  }
  expect((await pedir('delete', `/jugadores/${azul[0]}`, ADMIN)).status).toBe(409);
  const nuevo = oid();
  await Jugador.collection.insertOne({ _id: nuevo, nombre: 'Sin partidos', creadoPor: 'org' });
  await M.PlayerRating.create({ playerId: nuevo, ...SCOPE });
  expect((await pedir('delete', `/jugadores/${nuevo}`, ADMIN)).status).toBe(200);
  expect(await rating(nuevo)).toBeNull();
});

describe('La Plaza', () => {
  const crearLobby = async () => {
    const [a, b, afk] = [oid(), oid(), oid()];
    const _id = oid();
    await M.Lobby.collection.insertOne({
      _id, title: 'Plaza', host: 'host', rivalCaptainUid: 'rival', status: 'playing', ...SCOPE, maxPlayers: 18,
      location: { name: 'Plaza', coordinates: { lat: 0, lng: 0 } },
      scheduledDate: new Date('2027-02-01T18:00:00Z'), officials: [], votedUsers: [],
      players: [
        { player: a, userUid: 'host', team: 'A', confirmed: true },
        { player: b, userUid: 'rival', team: 'B', confirmed: true },
        { player: afk, userUid: 'x', team: 'A', confirmed: false },
      ],
    });
    return { id: String(_id), a, b, afk };
  };

  test('confirmar varias veces, incluso a la vez, cuenta un solo partido', async () => {
    const { id, a, b } = await crearLobby();
    expect((await pedir('post', `/plaza/lobbies/${id}/result`, 'host', { scoreA: 3, scoreB: 1 })).status).toBe(200);
    const r = await Promise.all([1, 2, 3].map(() => pedir('post', `/plaza/lobbies/${id}/confirm`, 'rival')));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409, 409]);
    expect((await pedir('post', `/plaza/lobbies/${id}/result`, 'host', { scoreA: 9, scoreB: 0 })).status).toBe(409);
    expect((await pedir('post', `/plaza/lobbies/${id}/confirm`, 'rival')).status).toBe(409);

    expect(await rating(a)).toMatchObject({ rating: 1504.8, matchesPlayed: 1 });
    expect((await rating(b)).rating).toBe(1495.2);
    const [partido, ...otros] = await M.Partido.find({}).lean();
    expect(otros).toHaveLength(0);
    expect(partido).toMatchObject({ marcadorLocal: 3, marcadorVisitante: 1, estado: 'finalizado' });

    // El host creó el partido, pero no puede cambiar solo lo que se cerró por consenso.
    expect((await pedir('put', `/partidos/${partido._id}`, 'host', { marcadorVisitante: 9 })).status).toBe(409);
    expect((await pedir('put', `/partidos/${partido._id}/recalcular-marcador`, 'host')).status).toBe(409);
  });

  test('el recálculo global conserva AFK y peso, también en partidos viejos guardados 0-0', async () => {
    const { id, a, afk } = await crearLobby();
    await pedir('post', `/plaza/lobbies/${id}/result`, 'host', { scoreA: 3, scoreB: 1 });
    await pedir('post', `/plaza/lobbies/${id}/confirm`, 'rival');
    const antes = [(await rating(a)).rating, (await rating(afk)).rating];
    // Así quedaban guardados antes de este cambio.
    await M.Partido.updateMany({}, { $set: { marcadorLocal: 0, marcadorVisitante: 0, marcadorModificadoManualmente: false }, $unset: { 'rankedMeta.multiplicador': 1 } });
    await (await M.Partido.findOne({})).save();
    expect((await rating(a)).rating).toBe(antes[0]);
    expect((await pedir('post', '/ranked/recalculate-global', ADMIN)).status).toBe(200);
    expect([(await rating(a)).rating, (await rating(afk)).rating]).toEqual(antes);
  });
});
