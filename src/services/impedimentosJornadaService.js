// services/impedimentosJornadaService.js
//
// Dentro de una jornada una persona no arbitra dos partidos que se pisan. Es lo único que se impide:
// ir de una sede a la otra, o que un equipo arbitre mientras juega (puede mandar a otra gente), se
// avisa en cuerpoArbitralService y designacionArbitralService. Entre partidos sueltos también se avisa
// nomás, porque la hora puede estar mal cargada.
import AsignacionPartido from '../models/Partido/AsignacionPartido.js';
import Partido from '../models/Partido/Partido.js';
import Usuario from '../models/Usuario.js';
import { CUERPO_ARBITRAL } from '../constants/matchPermissions.js';
import { mismaJornada } from '../utils/lugarPartido.js';
import { seSuperponen } from '../utils/repartoArbitral.js';
import { margenEntrePartidos } from './margenJornadaService.js';

const CAMPOS = 'nombrePartido fecha fechaConfirmada sede ubicacion actividad';
const nombreDe = (p) => p.nombrePartido || 'un partido por definir';

/**
 * Error legible, o null, si a todas estas `personas` se las pone a arbitrar todos estos partidos.
 * `sinContar`: asignaciones que se van a borrar en el mismo pedido.
 */
export async function impedimentoDeJornada({ partidos: ids, personas, sinContar = [] }) {
  if (!personas.length) return null;
  const pedidos = await Partido.find({ _id: { $in: ids }, actividad: { $ne: null }, estado: { $in: ['programado', 'en_juego'] } }).select(CAMPOS).lean();
  if (!pedidos.length) return null;
  const jornada = await Partido.find({ actividad: { $in: pedidos.map((p) => p.actividad) }, estado: { $in: ['programado', 'en_juego', 'finalizado'] } }).select(CAMPOS).lean();
  const [asignadas, margen] = await Promise.all([
    AsignacionPartido.find({ partido: { $in: jornada.map((p) => p._id) }, usuarioId: { $in: personas }, estado: 'activa', rol: { $in: Object.keys(CUERPO_ARBITRAL) }, _id: { $nin: sinContar } }).select('partido usuarioId').lean(),
    margenEntrePartidos(pedidos, { viaje: false }),
  ]);
  const elegido = new Set(pedidos.map((p) => String(p._id)));
  for (const p of pedidos) {
    for (const o of jornada) {
      if (String(o._id) === String(p._id) || !mismaJornada(o, p) || !seSuperponen(p, o, margen(p, o))) continue;
      const persona = personas.find((u) => elegido.has(String(o._id)) || asignadas.some((a) => a.usuarioId === String(u) && String(a.partido) === String(o._id)));
      if (!persona) continue;
      const quien = (await Usuario.findById(persona).select('nombre').lean())?.nombre || 'Esa persona';
      return `${quien} no puede arbitrar ${nombreDe(p)}: se pisa con ${nombreDe(o)}.`;
    }
  }
  return null;
}
