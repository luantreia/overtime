// services/filasJugadorService.js
//
// Una fila por partido para un jugador, con la fuente ya resuelta (oficial o planilla propia del
// equipo). Es la misma regla que usa el DT en filasAnaliticasService (ver fuenteEstadisticasService).
//
// Privacidad: las planillas del equipo son privadas. Este servicio sólo lee las filas de
// PlanillaPresente con `jugador = jugadorId`, o sea, las del propio jugador. Nunca los
// números de otros presentes de la misma planilla. El controlador ya exige ser dueño, admin de la
// ficha o Super Admin antes de llamarlo.

import mongoose from 'mongoose';
import Partido from '../models/Partido/Partido.js';
import JugadorPartido from '../models/Jugador/JugadorPartido.js';
import EstadisticasJugadorPartido from '../models/Jugador/EstadisticasJugadorPartido.js';
import EstadisticasJugadorPartidoManual from '../models/Jugador/EstadisticasJugadorPartidoManual.js';
import PlanillaEquipo from '../models/Equipo/PlanillaEquipo.js';
import PlanillaPresente from '../models/Equipo/PlanillaPresente.js';
import PlanillaEstadistica from '../models/Equipo/PlanillaEstadistica.js';
import { resolverFuentePartido } from './fuenteEstadisticasService.js';
import { CAMPOS_NOMBRES_PARTIDO, POPULATE_NOMBRES_PARTIDO, nombrePartidoDesde, tieneFechaConfirmada } from '../utils/nombresPartido.js';

const { Types } = mongoose;
const METRICAS = ['throws', 'hits', 'outs', 'catches'];

const sumar = (acum, fila) => {
  for (const m of METRICAS) acum[m] += fila[m] || 0;
  return acum;
};
const vacio = () => ({ throws: 0, hits: 0, outs: 0, catches: 0 });

/**
 * ¿La suma tiene algún número distinto de cero? Una fila con todo en 0 es casi siempre un
 * placeholder (un presente sin estadísticas cargadas, o una fila oficial vacía): no es un dato
 * y en la tabla por partido sólo mete ruido.
 */
export const tieneDatos = (suma) => METRICAS.some((m) => (suma?.[m] || 0) > 0);

/**
 * @param {string} jugadorId
 * @param {{ estadosVisibles: string[] }} opciones  estados de publicación de las filas oficiales.
 * @returns {Promise<Array<{
 *   partidoId: string, fecha: Date|null, fechaConfirmada: boolean, nombrePartido: string|null, fuente: 'oficial'|'planilla',
 *   throws: number, hits: number, outs: number, catches: number
 * }>>} Sólo partidos con fuente resuelta. Un partido sin datos no aparece.
 */
export async function obtenerFilasJugadorPorPartido(jugadorId, { estadosVisibles }) {
  // 1) Oficial: filas publicadas del jugador, agrupadas por partido.
  const jugadorPartidos = await JugadorPartido.find({ jugador: jugadorId }).select('_id partido').lean();
  const partidoPorJp = new Map(jugadorPartidos.map((jp) => [String(jp._id), String(jp.partido)]));
  const visiblesPorPartido = async (Modelo) => {
    const porPartido = new Map();
    if (!jugadorPartidos.length) return porPartido;
    const cargadas = await Modelo.find({
      jugadorPartido: { $in: jugadorPartidos.map((jp) => jp._id) },
      estadoPublicacion: { $in: estadosVisibles },
    })
      .select('jugadorPartido throws hits outs catches')
      .lean();
    for (const fila of cargadas) {
      const pid = partidoPorJp.get(String(fila.jugadorPartido));
      if (!pid) continue;
      if (!porPartido.has(pid)) porPartido.set(pid, vacio());
      sumar(porPartido.get(pid), fila);
    }
    return porPartido;
  };
  // La carga directa va a otra colección y nunca pasa por el total calculado desde los sets.
  const [oficialPorPartido, manualPorPartido] = await Promise.all([
    visiblesPorPartido(EstadisticasJugadorPartido),
    visiblesPorPartido(EstadisticasJugadorPartidoManual),
  ]);

  // 2) Planilla propia: sólo presentes que son el propio jugador, y sólo planillas de equipo.
  const presentes = await PlanillaPresente.find({ jugador: jugadorId }).select('_id planilla').lean();
  const planillaIds = [...new Set(presentes.map((p) => String(p.planilla)))];
  const planillas = planillaIds.length
    ? await PlanillaEquipo.find({ _id: { $in: planillaIds }, tipoDuenio: 'equipo' })
        .select('_id partido fuentePreferida')
        .lean()
    : [];
  const planillaPorId = new Map(planillas.map((p) => [String(p._id), p]));

  const presenteIds = presentes
    .filter((p) => planillaPorId.has(String(p.planilla)))
    .map((p) => p._id);
  const presentePorId = new Map(presentes.map((p) => [String(p._id), String(p.planilla)]));

  const statsPlanilla = presenteIds.length
    ? await PlanillaEstadistica.find({ planillaPresente: { $in: presenteIds } })
        .select('planilla planillaPresente throws hits outs catches')
        .lean()
    : [];

  const planillaPorPartido = new Map(); // partidoId -> { fuentePreferida, suma, filas }
  for (const fila of statsPlanilla) {
    const planillaId = presentePorId.get(String(fila.planillaPresente)) ?? String(fila.planilla);
    const pl = planillaPorId.get(planillaId);
    if (!pl) continue;
    const pid = String(pl.partido);
    if (!planillaPorPartido.has(pid)) {
      planillaPorPartido.set(pid, { fuentePreferida: pl.fuentePreferida, suma: vacio(), filas: 0 });
    }
    const entrada = planillaPorPartido.get(pid);
    sumar(entrada.suma, fila);
    entrada.filas += 1;
  }

  // 3) Resolver la fuente por partido. Sólo cuentan fuentes con algún número distinto de cero.
  const partidoIds = [...new Set([...oficialPorPartido.keys(), ...manualPorPartido.keys(), ...planillaPorPartido.keys()])]
    .filter((pid) => Types.ObjectId.isValid(pid));
  if (partidoIds.length === 0) return [];

  const partidos = await Partido.find({ _id: { $in: partidoIds } })
    .select(`modoEstadisticas ${CAMPOS_NOMBRES_PARTIDO}`)
    .populate(POPULATE_NOMBRES_PARTIDO)
    .lean();
  const partidoDoc = new Map(partidos.map((p) => [String(p._id), p]));

  const filas = [];
  for (const pid of partidoIds) {
    const p = partidoDoc.get(pid);
    const manual = p?.modoEstadisticas === 'manual' ? manualPorPartido.get(pid) : undefined;
    const oficial = manual ?? oficialPorPartido.get(pid);
    const planilla = planillaPorPartido.get(pid);
    const fuente = resolverFuentePartido({
      hayOficial: tieneDatos(oficial),
      hayPlanilla: Boolean(planilla && planilla.filas > 0 && tieneDatos(planilla.suma)),
      fuentePreferida: planilla?.fuentePreferida,
    });
    if (!fuente) continue;

    const datos = fuente === 'oficial' ? oficial : planilla.suma;
    filas.push({
      partidoId: pid,
      fecha: p?.fecha ?? null,
      fechaConfirmada: tieneFechaConfirmada(p),
      nombrePartido: nombrePartidoDesde(p),
      fuente,
      throws: datos.throws,
      hits: datos.hits,
      outs: datos.outs,
      catches: datos.catches,
    });
  }

  return filas.sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
}
