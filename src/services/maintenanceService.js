import mongoose from 'mongoose';
import Partido from '../models/Partido/Partido.js';
import PlayerRating from '../models/Jugador/PlayerRating.js';
import RatingPeriodo from '../models/Jugador/RatingPeriodo.js';
import MatchPlayer from '../models/Partido/MatchPlayer.js';
import '../models/Plaza/Lobby.js';
import { applyRankedPeriodo, applyRankedResult, normalizeEnum, resultadoDePartido } from './ratingService.js';
import { rangoDePeriodo } from '../utils/periodoRanked.js';
import { competenciaDePartido, multiplicadorGlobal } from './rankedPartidoService.js';

const partidosRanked = (filtro) => Partido.find({
  ...filtro,
  estado: 'finalizado',
  isRanked: true,
  modalidad: { $exists: true },
  categoria: { $exists: true },
}).sort({ fecha: 1, _id: 1 }).lean();

/**
 * Los datos con que se aplicó un partido en su momento: resultado, AFK y peso en el global. Los de
 * La Plaza salen del lobby, porque los viejos quedaron guardados con marcador 0-0.
 */
async function datosDePartido(partido) {
  const competenciaId = await competenciaDePartido(partido);
  const lobby = competenciaId
    ? null
    : await mongoose.model('Lobby').findOne({ matchId: partido._id }).select('result appliedMultiplier').lean();
  const multiplicador = partido.rankedMeta?.multiplicador ?? lobby?.appliedMultiplier;
  const marcador = lobby?.result
    ? { marcadorLocal: lobby.result.scoreA, marcadorVisitante: lobby.result.scoreB }
    : partido;
  return {
    competenciaId,
    global: await multiplicadorGlobal({ competenciaId, multiplicador }),
    base: {
      partidoId: partido._id,
      modalidad: normalizeEnum(partido.rankedMeta?.modalidad || partido.modalidad),
      categoria: normalizeEnum(partido.rankedMeta?.categoria || partido.categoria),
      result: resultadoDePartido({
        marcadorLocal: marcador.marcadorLocal,
        marcadorVisitante: marcador.marcadorVisitante,
        rankedMeta: partido.rankedMeta,
      }),
      afkPlayerIds: (partido.rankedMeta?.afkPlayers || []).map(String),
    },
  };
}

async function reproducir(aplicar, filtro = {}) {
  const partidos = await partidosRanked(filtro);
  let totalProcessed = 0;
  let errores = 0;
  for (const partido of partidos) {
    try {
      if (await aplicar(partido, await datosDePartido(partido))) totalProcessed++;
    } catch (err) {
      errores++;
      console.error(`[ranked] error reproduciendo el partido ${partido._id}:`, err.message);
    }
  }
  return { totalProcessed, totalMatches: partidos.length, errores };
}

/** Borra el ranking global y lo rehace, en orden de fecha. No toca competencias ni temporadas. */
export async function recalculateGlobalRanking() {
  await PlayerRating.deleteMany({ competenciaId: null });
  await MatchPlayer.deleteMany({ competenciaId: null });
  return reproducir(async (_partido, { base, global }) => {
    if (global === null) return false;
    await applyRankedResult({ ...base, multiplier: global });
    return true;
  });
}

/** Rehace todas las temporadas del ranking (cuartos), global y de cada competencia. */
export async function recalcularPeriodos() {
  await RatingPeriodo.deleteMany({});
  return reproducir(async (partido, { base, competenciaId, global }) => {
    if (global !== null) await applyRankedPeriodo({ ...base, fecha: partido.fecha, multiplier: global });
    if (competenciaId) await applyRankedPeriodo({ ...base, competenciaId, fecha: partido.fecha });
    return true;
  });
}

/** Rehace una sola temporada (cuarto) de una competencia. */
export async function recalcularPeriodoDeCompetencia(nivel) {
  const { competenciaId, periodo, modalidad, categoria } = nivel;
  const { desde, hasta } = rangoDePeriodo(periodo);
  await RatingPeriodo.deleteMany({ competenciaId, periodo, modalidad, categoria });
  return reproducir(async (partido, { base, competenciaId: suya }) => {
    if (String(suya) !== String(competenciaId)) return false;
    if (base.modalidad !== modalidad || base.categoria !== categoria) return false;
    await applyRankedPeriodo({ ...base, competenciaId, fecha: partido.fecha });
    return true;
  }, { fecha: { $gte: desde, $lt: hasta } });
}
