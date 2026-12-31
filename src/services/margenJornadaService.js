// services/margenJornadaService.js
//
// Cuánto tiene que haber entre dos partidos para que una persona o un equipo llegue a los dos.
import Actividad from '../models/Actividad/Actividad.js';
import { MARGEN_CHOQUE } from '../utils/repartoArbitral.js';
import { enOtraSede, mismaJornada } from '../utils/lugarPartido.js';

/** Entre que termina en una sede y arranca en la otra. Es una estimación: sirve para avisar, no para impedir. */
const VIAJE = 3600000;

/**
 * Una hora, salvo dentro de una jornada: ahí es lo que dura un partido, más el viaje si son sedes
 * distintas. Con `viaje: false`, sólo lo que dura: con menos que eso se pisan. Devuelve la función
 * (a, b) => milisegundos. Los partidos tienen que traer `actividad`, `sede` y `ubicacion`.
 */
export async function margenEntrePartidos(partidos, { viaje = true } = {}) {
  const ids = [...new Set(partidos.map((p) => p?.actividad).filter(Boolean).map((a) => String(a._id ?? a)))];
  const jornadas = ids.length ? await Actividad.find({ _id: { $in: ids }, 'programa.minutosPorPartido': { $gt: 0 } }).select('programa.minutosPorPartido').lean() : [];
  const minutos = new Map(jornadas.map((j) => [String(j._id), j.programa.minutosPorPartido]));
  return (a, b) => {
    const m = mismaJornada(a, b) && minutos.get(String(a.actividad._id ?? a.actividad));
    if (!m) return MARGEN_CHOQUE;
    return m * 60000 + (viaje && enOtraSede(a, b) ? VIAJE : 0);
  };
}
