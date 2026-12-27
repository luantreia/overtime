import mongoose from 'mongoose';
import PlayerRating from '../models/Jugador/PlayerRating.js';
import RatingPeriodo from '../models/Jugador/RatingPeriodo.js';
import MatchPlayer from '../models/Partido/MatchPlayer.js';
import MatchTeam from '../models/Partido/MatchTeam.js';
import { ratingDeTemporadaAnterior, temporadasCerradas } from './temporadasPrevias.js';
import { periodoCerrado, periodoDeFecha, ratingInicialDePeriodo } from '../utils/periodoRanked.js';

const redondear = (n) => Math.round(n * 10) / 10;
const CONTADOR = { win: 'wins', loss: 'losses', draw: 'draws' };

export function kFactor(matchesPlayed, rating) {
  if ((matchesPlayed || 0) < 30) return 32;
  if (rating > 2400) return 16;
  return 24;
}

export function expectedScore(rA, rB) {
  return 1 / (1 + Math.pow(10, (rB - rA) / 400));
}

export function normalizeEnum(val) {
  if (!val) return val;
  const s = val.toLowerCase().trim();
  if (s === 'foam') return 'Foam';
  if (s === 'cloth') return 'Cloth';
  if (s === 'masculino') return 'Masculino';
  if (s === 'femenino') return 'Femenino';
  if (s === 'mixto') return 'Mixto';
  if (s === 'libre') return 'Libre';
  return val;
}

export function resolveSnapshotOutcome(snapshot) {
  if (snapshot?.outcome === 'win' || snapshot?.outcome === 'loss' || snapshot?.outcome === 'draw') {
    return snapshot.outcome;
  }
  if (snapshot?.isAFK === true) return 'loss';
  if (snapshot?.win === true) return 'win';
  if (snapshot?.win === false) return 'loss';
  if (typeof snapshot?.delta === 'number') {
    if (snapshot.delta > 0) return 'win';
    if (snapshot.delta < 0) return 'loss';
    return 'draw';
  }
  return 'loss';
}

/** Color ganador según el marcador del partido. */
export function resultadoDePartido({ marcadorLocal, marcadorVisitante, rankedMeta }) {
  if (marcadorLocal > marcadorVisitante) return rankedMeta?.teamColors?.local || 'rojo';
  if (marcadorVisitante > marcadorLocal) return rankedMeta?.teamColors?.visitante || 'azul';
  return 'empate';
}

export async function getOrCreatePlayerRating({ playerId, competenciaId: rawCompId, temporadaId: rawTempId, modalidad: rawMod, categoria: rawCat }) {
  const modalidad = normalizeEnum(rawMod);
  const categoria = normalizeEnum(rawCat);
  const competenciaId = rawCompId || null;
  const temporadaId = rawTempId || null;
  const query = { playerId, competenciaId, temporadaId, modalidad, categoria };
  const pr = await PlayerRating.findOne(query);
  if (pr) return pr;
  try {
    return await PlayerRating.create(query);
  } catch (err) {
    if (err.code === 11000) return PlayerRating.findOne(query); // otra llamada lo creó recién
    throw err;
  }
}

/**
 * Cuánto suma o resta cada jugador. Función pura.
 * jugadores: [{ playerId, teamColor, rating, matchesPlayed }]
 * El AFK pierde siempre, aunque su equipo gane (regla de producto confirmada).
 */
export function calcularDeltas({ jugadores, result, afkPlayerIds = [], multiplier = 1 }) {
  const promedio = (color) => {
    const equipo = jugadores.filter((j) => j.teamColor === color);
    return equipo.length ? equipo.reduce((s, j) => s + (j.rating || 1500), 0) / equipo.length : 1500;
  };
  const teamAverages = { rojo: promedio('rojo'), azul: promedio('azul') };
  const esperadoRojo = expectedScore(teamAverages.rojo, teamAverages.azul);
  const esperado = { rojo: esperadoRojo, azul: 1 - esperadoRojo };
  const puntaje = (color) => (result === 'empate' ? 0.5 : result === color ? 1 : 0);

  const players = jugadores.map((j) => {
    const { teamColor } = j;
    const isAFK = afkPlayerIds.includes(String(j.playerId));
    const S = puntaje(teamColor);
    let delta = kFactor(j.matchesPlayed, j.rating) * (S - esperado[teamColor]);
    let outcome = S === 1 ? 'win' : S === 0 ? 'loss' : 'draw';
    if (isAFK) {
      // El doble de lo que pierde el equipo perdedor (en empate, de lo que perdería el suyo).
      const perdedor = result === 'rojo' ? 'azul' : result === 'azul' ? 'rojo' : teamColor;
      delta = -Math.max(15, 32 * esperado[perdedor]) * 2;
      outcome = 'loss';
    }
    delta = redondear(delta * multiplier);
    return { playerId: j.playerId, teamColor, isAFK, outcome, pre: j.rating, post: redondear(j.rating + delta), delta };
  });
  return { teamAverages, players };
}

async function cargarEquipos(partidoId) {
  const teams = await MatchTeam.find({ partidoId }).lean();
  return ['rojo', 'azul'].flatMap((color) =>
    (teams.find((t) => t.color === color)?.players || []).map((playerId) => ({ playerId, teamColor: color })));
}

// Suma (o resta, con signo -1) un partido a un documento de rating en una sola operación atómica.
const sumarAlRating = (delta, outcome, signo = 1) => ({
  rating: { $round: [{ $add: ['$rating', signo * delta] }, 1] },
  matchesPlayed: { $max: [0, { $add: [{ $ifNull: ['$matchesPlayed', 0] }, signo] }] },
  [CONTADOR[outcome]]: { $max: [0, { $add: [{ $ifNull: [`$${CONTADOR[outcome]}`, 0] }, signo] }] },
  updatedAt: '$$NOW',
});

/**
 * Aplica un partido a un nivel (global, competencia o temporada). Es idempotente por jugador: la
 * fila de MatchPlayer con delta es la reserva, y sólo quien la escribe toca el rating. Un segundo
 * finalize, simultáneo o posterior, no suma de nuevo; y si el primero se cortó a la mitad, el
 * reintento completa a los que faltan. Las filas sin delta que crea /ranked/match no cuentan.
 */
export async function applyRankedResult({
  partidoId,
  competenciaId: rawCompId,
  temporadaId: rawTempId,
  modalidad: rawMod,
  categoria: rawCat,
  result,
  afkPlayerIds = [],
  multiplier = 1,
}) {
  const modalidad = normalizeEnum(rawMod);
  const categoria = normalizeEnum(rawCat);
  const competenciaId = rawCompId || null;
  const temporadaId = rawTempId || null;
  const scope = { competenciaId, temporadaId };

  const equipos = await cargarEquipos(partidoId);
  const ids = equipos.map((j) => String(j.playerId));

  const aplicadas = await MatchPlayer.find({ partidoId, ...scope, delta: { $ne: null } }).lean();
  const yaTiene = new Map(aplicadas.map((m) => [String(m.playerId), m]));
  if (aplicadas.length && ids.every((id) => yaTiene.has(id))) {
    return {
      yaAplicado: true,
      teamAverages: null,
      players: aplicadas.map((m) => ({
        playerId: m.playerId, pre: m.preRating, post: m.postRating, delta: m.delta, teamColor: m.teamColor, isAFK: m.isAFK,
      })),
    };
  }

  // Filas sin aplicar de jugadores que ya no están en los equipos.
  await MatchPlayer.deleteMany({ partidoId, ...scope, delta: null, playerId: { $nin: ids } });

  const jugadores = await Promise.all(equipos.map(async (j) => {
    const pr = await getOrCreatePlayerRating({ playerId: j.playerId, ...scope, modalidad, categoria });
    // Si ya se le aplicó (reintento), el esperado se calcula con el rating que tenía antes.
    const previa = yaTiene.get(String(j.playerId));
    return { ...j, ratingId: pr._id, rating: previa?.preRating ?? pr.rating, matchesPlayed: pr.matchesPlayed };
  }));

  const { teamAverages, players } = calcularDeltas({ jugadores, result, afkPlayerIds, multiplier });

  await Promise.all(players.map(async (p, i) => {
    if (yaTiene.has(String(p.playerId))) return;
    const fila = { partidoId, playerId: p.playerId, ...scope };
    try {
      await MatchPlayer.updateOne(
        { ...fila, delta: null },
        {
          $set: {
            teamColor: p.teamColor, preRating: p.pre, postRating: p.post, delta: p.delta,
            win: p.outcome === 'win', outcome: p.outcome, isAFK: p.isAFK, modalidad, categoria,
          },
        },
        { upsert: true },
      );
    } catch (err) {
      if (err.code === 11000) return; // otra llamada simultánea ya lo aplicó
      throw err;
    }
    try {
      await PlayerRating.updateOne(
        { _id: jugadores[i].ratingId },
        [{ $set: { ...sumarAlRating(p.delta, p.outcome), lastDelta: p.delta } }],
      );
    } catch (err) {
      await MatchPlayer.updateOne(fila, { $unset: { delta: 1, outcome: 1, win: 1, preRating: 1, postRating: 1 } });
      throw err;
    }
  }));

  return { teamAverages, players };
}

/** Rating con el que arranca un cuarto: reinicio parcial sobre la última temporada jugada. */
async function getOrCreateRatingPeriodo({ playerId, competenciaId, periodo, modalidad, categoria }) {
  const clave = { playerId, competenciaId, modalidad, categoria };
  const actual = await RatingPeriodo.findOne({ ...clave, periodo }).lean();
  if (actual) return actual;
  const inicial = ratingInicialDePeriodo(await ratingDeTemporadaAnterior(clave, periodo));
  const guardar = () => RatingPeriodo.findOneAndUpdate(
    { ...clave, periodo },
    { $setOnInsert: { ratingInicial: inicial, rating: inicial } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
  try {
    return await guardar();
  } catch (err) {
    if (err.code === 11000) return guardar(); // otra llamada lo creó recién
    throw err;
  }
}

/** Aplica un partido al ranking del cuarto en que se jugó. Idempotente por jugador. */
export async function applyRankedPeriodo({
  partidoId, competenciaId: rawCompId, fecha, modalidad: rawMod, categoria: rawCat, result, afkPlayerIds = [], multiplier = 1,
}) {
  const periodo = periodoDeFecha(fecha);
  if (!periodo) return null;
  const base = {
    competenciaId: rawCompId || null, periodo, modalidad: normalizeEnum(rawMod), categoria: normalizeEnum(rawCat),
  };
  const equipos = await cargarEquipos(partidoId);
  const jugadores = await Promise.all(equipos.map(async (j) => {
    const doc = await getOrCreateRatingPeriodo({ playerId: j.playerId, ...base });
    return { ...j, docId: doc._id, rating: doc.rating, matchesPlayed: doc.matchesPlayed };
  }));
  const { players } = calcularDeltas({ jugadores, result, afkPlayerIds, multiplier });
  const id = new mongoose.Types.ObjectId(String(partidoId));
  await Promise.all(players.map((p, i) => RatingPeriodo.updateOne(
    { _id: jugadores[i].docId, 'partidos.partidoId': { $ne: id } },
    [{
      $set: {
        ...sumarAlRating(p.delta, p.outcome),
        lastDelta: p.delta,
        partidos: { $concatArrays: [{ $ifNull: ['$partidos', []] }, [{ partidoId: id, delta: p.delta, outcome: p.outcome }]] },
      },
    }],
  )));
  return periodo;
}

/**
 * Saca de todos los niveles y cuartos lo que sumó un partido, salvo de las temporadas terminadas, que
 * conservan su tabla y el detalle con que se armó. Cada fila se borra antes de tocar el
 * rating: dos reversiones simultáneas no restan dos veces, y si una se corta, repetirla termina el
 * trabajo. Los equipos (MatchTeam) se conservan: revertir el rating no cambia quién jugó.
 */
export async function revertRankedResult(partidoId) {
  const id = typeof partidoId === 'object' && partidoId.partidoId ? partidoId.partidoId : partidoId;

  const snapshots = await MatchPlayer.find({ partidoId: id }).select('_id temporadaId').lean();
  const cerradas = await temporadasCerradas(snapshots.map((s) => s.temporadaId));
  await Promise.all(snapshots.filter((s) => !cerradas.has(String(s.temporadaId))).map(async ({ _id }) => {
    const snap = await MatchPlayer.findOneAndDelete({ _id }).lean();
    if (typeof snap?.delta !== 'number') return;
    try {
      await PlayerRating.updateOne(
        {
          playerId: snap.playerId,
          competenciaId: snap.competenciaId || null,
          temporadaId: snap.temporadaId || null,
          modalidad: snap.modalidad,
          categoria: snap.categoria,
        },
        [{ $set: sumarAlRating(snap.delta, resolveSnapshotOutcome(snap), -1) }],
      );
    } catch (err) {
      await MatchPlayer.create(snap);
      throw err;
    }
  }));

  const objectId = new mongoose.Types.ObjectId(String(id));
  const periodos = await RatingPeriodo.find({ 'partidos.partidoId': objectId }).lean();
  await Promise.all(periodos.filter((doc) => !periodoCerrado(doc.periodo)).map((doc) => {
    const p = doc.partidos.find((x) => String(x.partidoId) === String(objectId));
    return RatingPeriodo.updateOne(
      { _id: doc._id, 'partidos.partidoId': objectId },
      [{
        $set: {
          ...sumarAlRating(p.delta, p.outcome, -1),
          partidos: { $filter: { input: '$partidos', cond: { $ne: ['$$this.partidoId', objectId] } } },
        },
      }],
    );
  }));
}

/**
 * Con qué resultado se aplicó el rating de un partido ('rojo' | 'azul' | 'empate'), o null si no
 * hay deltas. Se deduce de las filas aplicadas; los AFK no sirven porque pierden siempre.
 */
export async function resultadoAplicado(partidoId) {
  // Las filas de una temporada terminada no se corrigen: el resultado vigente es el del histórico.
  const fila = await MatchPlayer.findOne({ partidoId, temporadaId: null, delta: { $ne: null }, isAFK: { $ne: true } }).lean();
  if (!fila?.teamColor) return null;
  const outcome = resolveSnapshotOutcome(fila);
  if (outcome === 'draw') return 'empate';
  const rival = fila.teamColor === 'rojo' ? 'azul' : 'rojo';
  return outcome === 'win' ? fila.teamColor : rival;
}

/** Rehace el rating de un jugador en un cuarto sumando sus partidos. Sin partidos, borra la fila. */
export async function reconstruirRatingPeriodo(query) {
  const doc = await RatingPeriodo.findOne(query);
  if (!doc) return null;
  if (!doc.partidos.length) {
    await doc.deleteOne();
    return null;
  }
  Object.assign(doc, { rating: doc.ratingInicial, matchesPlayed: doc.partidos.length, wins: 0, losses: 0, draws: 0 });
  for (const p of doc.partidos) {
    doc.rating += p.delta;
    doc[CONTADOR[p.outcome]]++;
    doc.lastDelta = p.delta;
  }
  doc.rating = redondear(doc.rating);
  return doc.save();
}

/** Rehace el rating de un jugador en un nivel sumando sus partidos. Sin partidos, borra la fila. */
export async function reconstruirRating({ playerId, competenciaId, temporadaId, modalidad, categoria }) {
  const query = { playerId, competenciaId: competenciaId || null, temporadaId: temporadaId || null, modalidad, categoria };
  const history = await MatchPlayer.find({ ...query, delta: { $ne: null } }).sort({ createdAt: 1 }).lean();
  if (!history.length) {
    await PlayerRating.deleteOne(query);
    return null;
  }
  const total = { rating: 1500, wins: 0, losses: 0, draws: 0 };
  for (const m of history) {
    total.rating += m.delta;
    total[CONTADOR[resolveSnapshotOutcome(m)]]++;
  }
  return PlayerRating.findOneAndUpdate(
    query,
    {
      $set: {
        ...total,
        rating: redondear(total.rating),
        matchesPlayed: history.length,
        lastDelta: history[history.length - 1].delta,
        updatedAt: new Date(),
      },
    },
    { upsert: true, new: true },
  );
}
