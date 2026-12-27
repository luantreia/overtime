// Lleva el resultado de un Partido ranked a todos los rankings que le corresponden.
import mongoose from 'mongoose';
import { applyRankedPeriodo, applyRankedResult, normalizeEnum, resultadoDePartido } from './ratingService.js';
import { temporadaPreviaDe } from './temporadasPrevias.js';
import { periodoCerrado, periodoDeFecha } from '../utils/periodoRanked.js';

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

/** Competencia del partido, deducida de la fase o la temporada si falta. */
export async function competenciaDePartido(partido) {
  const directa = partido.competencia?._id || partido.competencia;
  if (directa) return directa;
  let temporadaId = partido.temporada?._id || partido.temporada || partido.rankedMeta?.temporadaId;
  if (partido.fase) {
    const fase = await mongoose.model('Fase').findById(partido.fase?._id || partido.fase).select('temporada').lean();
    temporadaId = fase?.temporada || temporadaId;
  }
  if (!temporadaId) return null;
  const temporada = await mongoose.model('Temporada').findById(temporadaId).select('competencia').lean();
  return temporada?.competencia || null;
}

/**
 * Aplica el partido a la tabla de su temporada: el cuarto o, antes de 2027, la de la Temporada. Si la
 * temporada ya terminó no hace nada: el partido suma sólo al histórico.
 */
export async function aplicarATemporada({ fecha, ...datos }) {
  const periodo = periodoDeFecha(fecha);
  if (periodoCerrado(periodo)) return null;
  const previa = await temporadaPreviaDe(datos.competenciaId, periodo);
  return previa ? applyRankedResult({ ...datos, temporadaId: previa._id }) : applyRankedPeriodo({ ...datos, fecha });
}

/**
 * Aplica el partido al histórico y a la temporada (cuarto), del global y de su competencia.
 * Repetirlo no suma dos veces.
 */
export async function aplicarRankedDePartido(partido) {
  const competenciaId = await competenciaDePartido(partido);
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
    periodos.push(aplicarATemporada({ ...base, fecha, multiplier: global }));
  }
  if (competenciaId) {
    niveles.push(applyRankedResult({ ...base, competenciaId }));
    periodos.push(aplicarATemporada({ ...base, competenciaId, fecha }));
  }
  const [resultados] = await Promise.all([Promise.all(niveles), Promise.all(periodos)]);
  // El detalle que guarda el partido es el de su competencia o, si no tiene, el del global.
  const ultimo = resultados[resultados.length - 1];
  return {
    teamAverages: ultimo.teamAverages ?? undefined,
    players: ultimo.players.map((p) => ({ player: p.playerId, pre: p.pre, post: p.post, delta: p.delta, teamColor: p.teamColor })),
  };
}
