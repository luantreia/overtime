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
import EstadisticasJugadorSet from '../models/Jugador/EstadisticasJugadorSet.js';
import PlanillaSet from '../models/Equipo/PlanillaSet.js';
import SetPartido from '../models/Partido/SetPartido.js';
import Equipo from '../models/Equipo/Equipo.js';
import '../models/Competencia/Competencia.js';
import '../models/Competencia/Temporada.js';
import '../models/Competencia/Fase.js';
import { resolverFuentePartido } from './fuenteEstadisticasService.js';
import { CAMPOS_NOMBRES_PARTIDO, POPULATE_NOMBRES_PARTIDO, nombrePartidoDesde, tieneFechaConfirmada } from '../utils/nombresPartido.js';

const { Types } = mongoose;
const METRICAS = ['throws', 'hits', 'outs', 'catches'];

const sumar = (acum, fila) => {
  for (const m of METRICAS) acum[m] += fila[m] || 0;
  return acum;
};
const vacio = () => ({ throws: 0, hits: 0, outs: 0, catches: 0 });
const soloMetricas = (fila) => sumar(vacio(), fila);
const refConNombre = (doc) => (doc?._id ? { _id: String(doc._id), nombre: doc.nombre } : null);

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
 *   throws: number, hits: number, outs: number, catches: number,
 *   equipo: object|null, lod: boolean, modalidad: string|null, categoria: string|null,
 *   competencia: object|null, temporada: object|null, fase: object|null,
 *   sets: Array<{ numero: number, throws: number, hits: number, outs: number, catches: number }>
 * }>>} `equipo` es con el que jugó; `sets` viene vacío si sólo se cargó el total. Sólo partidos con fuente resuelta. Un partido sin datos no aparece.
 */
export async function obtenerFilasJugadorPorPartido(jugadorId, { estadosVisibles }) {
  // 1) Oficial: filas publicadas del jugador, agrupadas por partido.
  const jugadorPartidos = await JugadorPartido.find({ jugador: jugadorId }).select('_id partido equipo').lean();
  const equipoOficial = new Map(jugadorPartidos.map((jp) => [String(jp.partido), jp.equipo]));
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
  const presentes = await PlanillaPresente.find({ jugador: jugadorId }).select('_id planilla equipo').lean();
  const planillaIds = [...new Set(presentes.map((p) => String(p.planilla)))];
  const planillas = planillaIds.length
    ? await PlanillaEquipo.find({ _id: { $in: planillaIds }, tipoDuenio: 'equipo' })
        .select('_id partido equipo fuentePreferida')
        .lean()
    : [];
  const planillaPorId = new Map(planillas.map((p) => [String(p._id), p]));

  const presenteIds = presentes
    .filter((p) => planillaPorId.has(String(p.planilla)))
    .map((p) => p._id);
  const presentePorId = new Map(presentes.map((p) => [String(p._id), String(p.planilla)]));
  const equipoDePlanilla = new Map(
    presentes.map((p) => [String(p.planilla), p.equipo ?? planillaPorId.get(String(p.planilla))?.equipo]),
  );

  const statsPlanilla = presenteIds.length
    ? await PlanillaEstadistica.find({ planillaPresente: { $in: presenteIds } })
        .select('planilla planillaSet planillaPresente throws hits outs catches')
        .lean()
    : [];

  const planillaPorPartido = new Map(); // partidoId -> { fuentePreferida, suma, filas }
  for (const fila of statsPlanilla) {
    const planillaId = presentePorId.get(String(fila.planillaPresente)) ?? String(fila.planilla);
    const pl = planillaPorId.get(planillaId);
    if (!pl) continue;
    const pid = String(pl.partido);
    if (!planillaPorPartido.has(pid)) {
      planillaPorPartido.set(pid, {
        fuentePreferida: pl.fuentePreferida, equipo: equipoDePlanilla.get(planillaId), suma: vacio(), filas: 0, porSet: [],
      });
    }
    const entrada = planillaPorPartido.get(pid);
    sumar(entrada.suma, fila);
    entrada.filas += 1;
    if (fila.planillaSet) entrada.porSet.push(fila);
  }

  // 3) Resolver la fuente por partido. Sólo cuentan fuentes con algún número distinto de cero.
  const partidoIds = [...new Set([...oficialPorPartido.keys(), ...manualPorPartido.keys(), ...planillaPorPartido.keys()])]
    .filter((pid) => Types.ObjectId.isValid(pid));
  if (partidoIds.length === 0) return [];

  const partidos = await Partido.find({ _id: { $in: partidoIds } })
    .select(`modoEstadisticas isRanked modalidad categoria competencia temporada fase ${CAMPOS_NOMBRES_PARTIDO}`)
    .populate([
      ...POPULATE_NOMBRES_PARTIDO,
      { path: 'competencia', select: 'nombre' },
      { path: 'temporada', select: 'nombre' },
      { path: 'fase', select: 'nombre temporada', populate: { path: 'temporada', select: 'nombre' } },
    ])
    .lean();
  const partidoDoc = new Map(partidos.map((p) => [String(p._id), p]));

  const [setsOficiales, numeroDePlanillaSet] = await Promise.all([
    setsOficialesPorPartido(partidoPorJp, estadosVisibles),
    numerosDePlanillaSet(statsPlanilla),
  ]);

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
      equipo: (fuente === 'planilla' && planilla.equipo) || equipoOficial.get(pid) || null,
      lod: Boolean(p?.isRanked),
      modalidad: p?.modalidad ?? null,
      categoria: p?.categoria ?? null,
      competencia: refConNombre(p?.competencia),
      // Muchos partidos sólo guardan la fase: la temporada sale de ahí.
      temporada: refConNombre(p?.temporada) ?? refConNombre(p?.fase?.temporada),
      fase: refConNombre(p?.fase),
      sets: setsDe({ fuente, manual, planilla, oficiales: setsOficiales.get(pid), numeroDePlanillaSet }),
    });
  }

  const equipos = await Equipo.find({ _id: { $in: filas.map((f) => f.equipo).filter(Boolean) } }).select('nombre').lean();
  const equipoPorId = new Map(equipos.map((e) => [String(e._id), e]));
  for (const f of filas) f.equipo = refConNombre(equipoPorId.get(String(f.equipo)));

  return filas.sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
}

/** Los sets de la fuente elegida, en orden. La carga directa del partido no tiene detalle. */
function setsDe({ fuente, manual, planilla, oficiales, numeroDePlanillaSet }) {
  let sets = [];
  if (fuente === 'planilla') {
    sets = planilla.porSet.map((s) => ({ numero: numeroDePlanillaSet.get(String(s.planillaSet)), ...soloMetricas(s) }));
  } else if (!manual) {
    sets = oficiales ?? [];
  }
  return sets.filter((s) => s.numero).sort((a, b) => a.numero - b.numero);
}

/** Detalle por set de las filas oficiales visibles: partidoId -> [{ numero, ...métricas }]. */
async function setsOficialesPorPartido(partidoPorJp, estadosVisibles) {
  const porPartido = new Map();
  if (!partidoPorJp.size) return porPartido;
  const filas = await EstadisticasJugadorSet.find({
    jugadorPartido: { $in: [...partidoPorJp.keys()] },
    estadoPublicacion: { $in: estadosVisibles },
  }).select('set jugadorPartido throws hits outs catches').lean();
  const sets = await SetPartido.find({ _id: { $in: filas.map((f) => f.set) } }).select('numeroSet').lean();
  const numero = new Map(sets.map((s) => [String(s._id), s.numeroSet]));
  for (const f of filas) {
    const pid = partidoPorJp.get(String(f.jugadorPartido));
    if (!porPartido.has(pid)) porPartido.set(pid, []);
    porPartido.get(pid).push({ numero: numero.get(String(f.set)), ...soloMetricas(f) });
  }
  return porPartido;
}

async function numerosDePlanillaSet(filas) {
  const ids = filas.map((f) => f.planillaSet).filter(Boolean);
  const sets = ids.length ? await PlanillaSet.find({ _id: { $in: ids } }).select('numeroSet').lean() : [];
  return new Map(sets.map((s) => [String(s._id), s.numeroSet]));
}
