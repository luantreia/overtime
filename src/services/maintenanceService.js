import mongoose from 'mongoose';
import Partido from '../models/Partido/Partido.js';
import PlayerRating from '../models/Jugador/PlayerRating.js';
import RatingPeriodo from '../models/Jugador/RatingPeriodo.js';
import MatchPlayer from '../models/Partido/MatchPlayer.js';
import '../models/Plaza/Lobby.js';
import { applyRankedPeriodo, applyRankedResult, normalizeEnum, resultadoDePartido } from './ratingService.js';
import { temporadaPreviaDe } from './temporadasPrevias.js';
import { periodoActual, periodoDeFecha, rangoDePeriodo } from '../utils/periodoRanked.js';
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

// Un recálculo borra y rehace: dos a la vez sumarían los mismos partidos dos veces. El candado vive en
// memoria: el servidor corre en una sola instancia, y si se reinicia el recálculo también se corta.
let enCurso = null;
let ultimo = null;

/** Qué recálculo está corriendo y cómo terminó el último (null si el servidor se reinició). */
export const estadoRecalculo = () => ({ enCurso, ultimo });

const deAUno = (tipo, recalcular) => async (...args) => {
  if (enCurso) {
    throw Object.assign(new Error('Ya hay un recálculo del ranking en curso. Esperá a que termine.'), { status: 409 });
  }
  const inicio = new Date().toISOString();
  enCurso = { tipo, inicio, revisados: 0, total: 0 };
  try {
    const data = await recalcular(...args);
    ultimo = { tipo, inicio, ok: true, data };
    return data;
  } catch (err) {
    ultimo = { tipo, inicio, ok: false };
    throw err;
  } finally {
    enCurso = null;
  }
};

async function reproducir(aplicar, filtro = {}) {
  const partidos = await partidosRanked(filtro);
  enCurso.total = partidos.length;
  let totalProcessed = 0;
  let errores = 0;
  for (const partido of partidos) {
    try {
      if (await aplicar(partido, await datosDePartido(partido))) totalProcessed++;
    } catch (err) {
      errores++;
      console.error(`[ranked] error reproduciendo el partido ${partido._id}:`, err.message);
    }
    enCurso.revisados++;
  }
  return { totalProcessed, totalMatches: partidos.length, errores };
}

/** Borra el ranking global y lo rehace, en orden de fecha. No toca competencias ni temporadas. */
export const recalculateGlobalRanking = deAUno('global', async () => {
  await PlayerRating.deleteMany({ competenciaId: null });
  await MatchPlayer.deleteMany({ competenciaId: null });
  return reproducir(async (_partido, { base, global }) => {
    if (global === null) return false;
    await applyRankedResult({ ...base, multiplier: global });
    return true;
  });
});

/**
 * Rehace la temporada en curso (cuarto), global y de cada competencia. Las terminadas no se tocan, ni
 * las competencias que en este cuarto siguen con la tabla de su Temporada.
 */
export const recalcularPeriodos = deAUno('temporadas', async () => {
  const actual = periodoActual();
  await RatingPeriodo.deleteMany({ periodo: { $gte: actual } });
  return reproducir(async (partido, { base, competenciaId, global }) => {
    const { fecha } = partido;
    if (global !== null) await applyRankedPeriodo({ ...base, fecha, multiplier: global });
    if (competenciaId && !(await temporadaPreviaDe(competenciaId, periodoDeFecha(fecha)))) {
      await applyRankedPeriodo({ ...base, competenciaId, fecha });
    }
    return true;
  }, { fecha: { $gte: rangoDePeriodo(actual).desde } });
});

/** Rehace una sola temporada (cuarto) de una competencia. */
export const recalcularPeriodoDeCompetencia = deAUno('temporada-competencia', async (nivel) => {
  const { competenciaId, periodo, modalidad, categoria } = nivel;
  const { desde, hasta } = rangoDePeriodo(periodo);
  await RatingPeriodo.deleteMany({ competenciaId, periodo, modalidad, categoria });
  return reproducir(async (partido, { base, competenciaId: suya }) => {
    if (String(suya) !== String(competenciaId)) return false;
    if (base.modalidad !== modalidad || base.categoria !== categoria) return false;
    await applyRankedPeriodo({ ...base, competenciaId, fecha: partido.fecha });
    return true;
  }, { fecha: { $gte: desde, $lt: hasta } });
});
