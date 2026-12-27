import mongoose from 'mongoose';
import Partido from '../models/Partido/Partido.js';
import PlayerRating from '../models/Jugador/PlayerRating.js';
import RatingPeriodo from '../models/Jugador/RatingPeriodo.js';
import MatchPlayer from '../models/Partido/MatchPlayer.js';
import '../models/Plaza/Lobby.js';
import { applyRankedPeriodo, applyRankedResult, resultadoDePartido } from './ratingService.js';
import { contextoRanked, multiplicadorGlobal } from './rankedPartidoService.js';

const partidosRanked = () => Partido.find({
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
  const { competenciaId } = await contextoRanked(partido);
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
      modalidad: partido.rankedMeta?.modalidad || partido.modalidad,
      categoria: partido.rankedMeta?.categoria || partido.categoria,
      result: resultadoDePartido({
        marcadorLocal: marcador.marcadorLocal,
        marcadorVisitante: marcador.marcadorVisitante,
        rankedMeta: partido.rankedMeta,
      }),
      afkPlayerIds: (partido.rankedMeta?.afkPlayers || []).map(String),
    },
  };
}

async function reproducir(aplicar) {
  const partidos = await partidosRanked();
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

/** Rehace los rankings por cuarto (global y de cada competencia) desde los partidos. */
export async function recalcularPeriodos() {
  await RatingPeriodo.deleteMany({});
  return reproducir(async (partido, { base, competenciaId, global }) => {
    if (global !== null) await applyRankedPeriodo({ ...base, fecha: partido.fecha, multiplier: global });
    if (competenciaId) await applyRankedPeriodo({ ...base, competenciaId, fecha: partido.fecha });
    return true;
  });
}
