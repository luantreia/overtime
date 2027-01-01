// services/movimientosService.js
//
// Las reglas de ascenso y descenso de un torneo con divisiones, y a dónde iría cada equipo. El
// cálculo vive en utils/movimientosDivision.js; acá se leen los datos y se guardan las reglas.
import Fase from '../models/Competencia/Fase.js';
import Partido from '../models/Partido/Partido.js';
import { StandingsService } from './StandingsService.js';
import { ordenarFases } from '../utils/altaGuiadaPura.js';
import {
  ReglasError, calcularMovimientos, exigirQueEntren, leerReglas, ordenarDivisiones,
} from '../utils/movimientosDivision.js';
import Equipo from '../models/Equipo/Equipo.js';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';

/** La promoción que sigue a este torneo: la que lo nombra o, si ninguna, la primera antes del próximo. */
async function promocionDe(fase) {
  const fases = ordenarFases(await Fase.find({ temporada: fase.temporada }).select('tipo orden faseOrigenA').lean());
  const enlazada = fases.find((f) => f.tipo === 'promocion' && String(f.faseOrigenA ?? '') === String(fase._id));
  if (enlazada) return enlazada;
  const despues = fases.slice(fases.findIndex((f) => String(f._id) === String(fase._id)) + 1);
  const proximo = despues.findIndex((f) => f.tipo === 'liga');
  return (proximo < 0 ? despues : despues.slice(0, proximo)).find((f) => f.tipo === 'promocion' && !f.faseOrigenA) ?? null;
}

async function datosDe(fase) {
  const { tabla, sigueEmpatado } = await StandingsService.leerTabla(fase._id);
  const filas = tabla.filter((p) => p.participacionTemporada?.equipo && p.division).map((p) => ({
    equipo: String(p.participacionTemporada.equipo), division: p.division, posicion: p.posicionRelativa, fila: p,
  }));
  const inscripciones = await ParticipacionTemporada.find({ temporada: fase.temporada, estado: { $ne: 'activo' } }).select('equipo').lean();
  const promocion = await promocionDe(fase);
  const partidos = promocion
    ? await Partido.find({ fase: promocion._id, estado: { $ne: 'cancelado' } }).sort({ fecha: 1, _id: 1 })
      .select('equipoLocal equipoVisitante marcadorLocal marcadorVisitante estado').lean()
    : [];
  return {
    filas,
    bajas: inscripciones.map((i) => String(i.equipo)),
    partidos: partidos.map((p) => ({
      local: String(p.equipoLocal ?? ''), visitante: String(p.equipoVisitante ?? ''),
      marcadorLocal: p.marcadorLocal ?? 0, marcadorVisitante: p.marcadorVisitante ?? 0, jugado: p.estado === 'finalizado',
    })),
    empatados: (a, b) => sigueEmpatado(a.fila, b.fila),
  };
}

async function buscarFase(faseId) {
  const fase = await Fase.findById(faseId).select('temporada tipo estado configuracion.movimientos').lean();
  if (!fase) throw new ReglasError(404, 'No encontramos ese torneo.');
  if (fase.tipo !== 'liga') throw new ReglasError(400, 'Sólo hay ascensos y descensos en un torneo con tabla.');
  return fase;
}

const nombresDe = async (ids) => new Map((await Equipo.find({ _id: { $in: ids } }).select('nombre').lean()).map((e) => [String(e._id), e.nombre]));

/** A dónde iría cada equipo con la tabla de ahora. No escribe nada. `reglas: null`: el torneo no las tiene. */
export async function verMovimientos(faseId) {
  const fase = await buscarFase(faseId);
  const reglas = fase.configuracion?.movimientos ?? null;
  const pendientes = await Partido.countDocuments({ fase: faseId, estado: { $in: ['programado', 'en_juego'] } });
  const base = { reglas, tablaCerrada: fase.estado === 'finalizada', partidosPendientes: pendientes };
  if (!reglas) return { ...base, resultado: null };
  const datos = await datosDe(fase);
  const nombres = await nombresDe(datos.filas.map((f) => f.equipo));
  const resultado = calcularMovimientos({ ...datos, reglas });
  return { ...base, resultado: { ...resultado, equipos: resultado.equipos.map((e) => ({ ...e, nombre: nombres.get(e.equipo) ?? null })) } };
}

const destinoEnTexto = (e) => e?.a ?? (e?.cambio === 'a_definir' ? 'promoción' : null);

/**
 * Guarda las reglas del torneo. Con partidos ya jugados no se prohíbe, pero hay que confirmarlo: el
 * error dice qué equipos cambian de destino. Queda registrado quién lo hizo y qué había antes.
 */
export async function guardarReglas({ faseId, body, uid }) {
  const fase = await buscarFase(faseId);
  const antes = fase.configuracion?.movimientos ?? null;
  const reglas = leerReglas(body, antes ?? undefined);
  const datos = await datosDe(fase);
  const divisiones = ordenarDivisiones(datos.filas.map((f) => f.division));
  exigirQueEntren(reglas, divisiones.map((d) => datos.filas.filter((f) => f.division === d).length));

  if (antes && Object.keys(reglas).every((k) => reglas[k] === antes[k])) return { reglas, cambio: false };
  const empezado = !!(await Partido.exists({ fase: faseId, estado: { $in: ['en_juego', 'finalizado'] } }));
  if (empezado && body?.confirmar !== true) {
    const despues = calcularMovimientos({ ...datos, reglas }).equipos;
    const previo = new Map((antes ? calcularMovimientos({ ...datos, reglas: antes }).equipos : []).map((e) => [e.equipo, e]));
    const nombres = await nombresDe(datos.filas.map((f) => f.equipo));
    const error = new ReglasError(409, 'El torneo ya empezó: cambiar las reglas ahora puede perjudicar a un equipo. Confirmá si querés hacerlo igual.', 'CONFIRMAR');
    error.afectados = despues
      .map((e) => ({ equipo: e.equipo, nombre: nombres.get(e.equipo) ?? null, antes: antes ? destinoEnTexto(previo.get(e.equipo)) : e.de, despues: destinoEnTexto(e) }))
      .filter((e) => e.antes !== e.despues);
    throw error;
  }
  await Fase.updateOne({ _id: faseId }, {
    $set: { 'configuracion.movimientos': reglas },
    ...(empezado ? { $push: { cambiosDeReglas: { por: uid, en: new Date(), antes, despues: reglas } } } : {}),
  }, { runValidators: true });
  return { reglas, cambio: true };
}
