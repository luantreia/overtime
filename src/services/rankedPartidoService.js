// Lleva el resultado de un Partido ranked a todos los rankings que le corresponden.
import mongoose from 'mongoose';
import { applyRankedPeriodo, applyRankedResult, normalizeEnum, resultadoDePartido } from './ratingService.js';

export const MULTIPLICADOR_SIN_COMPETENCIA = 0.3;

/**
 * Peso del partido en el ranking global:
 *  - competencia de una organización verificada: 1
 *  - cualquier otra competencia: null (no suma al global)
 *  - sin competencia: el que fijó La Plaza (0.3 a 0.7), o 0.3
 */
export async function multiplicadorGlobal({ competenciaId, multiplicador }) {
  if (!competenciaId) return multiplicador ?? MULTIPLICADOR_SIN_COMPETENCIA;
  const comp = await mongoose.model('Competencia').findById(competenciaId).populate('organizacion', 'verificada').lean();
  return comp?.organizacion?.verificada ? 1 : null;
}

/** Competencia y temporada del partido, completadas desde la fase o la temporada si faltan. */
export async function contextoRanked(partido) {
  let competenciaId = partido.competencia?._id || partido.competencia || null;
  let temporadaId = partido.temporada?._id || partido.temporada || partido.rankedMeta?.temporadaId || null;
  if ((!temporadaId || !competenciaId) && partido.fase) {
    const fase = await mongoose.model('Fase').findById(partido.fase?._id || partido.fase).populate('temporada').lean();
    temporadaId = temporadaId || fase?.temporada?._id || null;
    competenciaId = competenciaId || fase?.temporada?.competencia || null;
  }
  if (!competenciaId && temporadaId) {
    const temporada = await mongoose.model('Temporada').findById(temporadaId).lean();
    competenciaId = temporada?.competencia || null;
  }
  return { competenciaId, temporadaId };
}

/** Aplica el partido a global, competencia, temporada y cuartos. Repetirlo no suma dos veces. */
export async function aplicarRankedDePartido(partido) {
  const { competenciaId, temporadaId } = await contextoRanked(partido);
  const global = await multiplicadorGlobal({ competenciaId, multiplicador: partido.rankedMeta?.multiplicador });
  const base = {
    partidoId: partido._id,
    modalidad: normalizeEnum(partido.rankedMeta?.modalidad || partido.modalidad),
    categoria: normalizeEnum(partido.rankedMeta?.categoria || partido.categoria),
    result: resultadoDePartido(partido),
    afkPlayerIds: (partido.rankedMeta?.afkPlayers || []).map(String),
  };
  const { fecha } = partido;

  const niveles = [];
  const periodos = [];
  if (global !== null) {
    niveles.push(applyRankedResult({ ...base, multiplier: global }));
    periodos.push(applyRankedPeriodo({ ...base, fecha, multiplier: global }));
  }
  if (competenciaId) {
    niveles.push(applyRankedResult({ ...base, competenciaId }));
    periodos.push(applyRankedPeriodo({ ...base, competenciaId, fecha }));
    if (temporadaId) niveles.push(applyRankedResult({ ...base, competenciaId, temporadaId }));
  }
  const [resultados] = await Promise.all([Promise.all(niveles), Promise.all(periodos)]);
  // El detalle que guarda el partido es el del nivel más específico.
  const ultimo = resultados[resultados.length - 1];
  return {
    teamAverages: ultimo.teamAverages ?? undefined,
    players: ultimo.players.map((p) => ({ player: p.playerId, pre: p.pre, post: p.post, delta: p.delta, teamColor: p.teamColor })),
  };
}
