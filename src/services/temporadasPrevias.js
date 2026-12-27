// Los rankings por cuarto empiezan en 2027. Antes, cada competencia tenía un ranking por Temporada de
// torneo: esas tablas son las oficiales y no se rehacen. Acá se resuelve qué tabla corresponde a cada
// cuarto anterior, para que se siga viendo tal como quedó.
import Temporada from '../models/Competencia/Temporada.js';
import PlayerRating from '../models/Jugador/PlayerRating.js';
import RatingPeriodo from '../models/Jugador/RatingPeriodo.js';
import { PRIMER_PERIODO, periodoCerrado, periodoDeFecha, rangoDePeriodo } from '../utils/periodoRanked.js';

/** Map de cuarto → { _id, nombre } de la Temporada cuya tabla vale en ese cuarto. */
export async function temporadasPrevias(competenciaId) {
  if (!competenciaId) return new Map();
  const temporadas = await Temporada.find({
    competencia: competenciaId, fechaInicio: { $lt: rangoDePeriodo(PRIMER_PERIODO).desde },
  }).select('nombre fechaInicio').sort({ fechaInicio: 1 }).lean();
  if (!temporadas.length) return new Map();
  const conTabla = new Set((await PlayerRating.distinct('temporadaId', {
    competenciaId, temporadaId: { $in: temporadas.map((t) => t._id) }, matchesPlayed: { $gt: 0 },
  })).map(String));
  return new Map(temporadas
    .filter((t) => t.fechaInicio && conTabla.has(String(t._id)))
    .map((t) => [periodoDeFecha(t.fechaInicio), { _id: t._id, nombre: t.nombre }]));
}

/** La Temporada cuya tabla vale en un cuarto, o null si ese cuarto tiene ranking propio. */
export async function temporadaPreviaDe(competenciaId, periodo) {
  if (!periodo || periodo >= PRIMER_PERIODO) return null;
  return (await temporadasPrevias(competenciaId)).get(periodo) ?? null;
}

/** Rating con que el jugador terminó su última temporada anterior a `periodo`, o undefined. */
export async function ratingDeTemporadaAnterior({ playerId, competenciaId, modalidad, categoria }, periodo) {
  const clave = { playerId, competenciaId, modalidad, categoria };
  const previas = await temporadasPrevias(competenciaId);
  const propio = await RatingPeriodo.findOne({ ...clave, periodo: { $lt: periodo, $nin: [...previas.keys()] } })
    .sort({ periodo: -1 }).select('periodo rating').lean();
  for (const [p, { _id }] of [...previas].sort(([a], [b]) => b.localeCompare(a))) {
    if (p >= periodo) continue;
    if (propio && propio.periodo > p) break;
    const fila = await PlayerRating.findOne({ ...clave, temporadaId: _id, matchesPlayed: { $gt: 0 } }).select('rating').lean();
    if (fila) return fila.rating;
  }
  return propio?.rating;
}

/** De estas Temporadas, los ids (string) de las que ya terminaron. */
export async function temporadasCerradas(ids) {
  const unicos = [...new Set(ids.filter(Boolean).map(String))];
  if (!unicos.length) return new Set();
  const temporadas = await Temporada.find({ _id: { $in: unicos } }).select('fechaInicio').lean();
  return new Set(temporadas.filter((t) => periodoCerrado(periodoDeFecha(t.fechaInicio))).map((t) => String(t._id)));
}

/** Las herramientas de ranking no tocan las tablas de temporadas terminadas. */
export async function exigirTemporadaAbierta({ periodo, temporadaId }) {
  if (periodoCerrado(periodo) || (await temporadasCerradas([temporadaId])).size) {
    throw Object.assign(new Error('Esa temporada ya terminó y su tabla está cerrada.'), { status: 409 });
  }
}
