// services/movimientosService.js
//
// Las reglas de ascenso y descenso de un torneo con divisiones, y a dónde iría cada equipo. El
// cálculo vive en utils/movimientosDivision.js; acá se leen los datos y se guardan las reglas.
import Fase from '../models/Competencia/Fase.js';
import Partido from '../models/Partido/Partido.js';
import { StandingsService } from './StandingsService.js';
import { ordenarFases } from '../utils/altaGuiadaPura.js';
import {
  ReglasError, calcularMovimientos, exigirQueEntren, leerReglas, ordenarDivisiones, textoCambioDeReglas,
} from '../utils/movimientosDivision.js';
import Equipo from '../models/Equipo/Equipo.js';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import ParticipacionFase from '../models/Equipo/ParticipacionFase.js';
import Temporada from '../models/Competencia/Temporada.js';
import mongoose from 'mongoose';
import { enFila } from './avanceLlaveService.js';
import { guardarPartidos } from './fixtureService.js';
import { adminsDelEquipo, avisarSinBloquear, crear } from './notificacionService.js';

/**
 * Lo que sigue a este torneo en la misma temporada. La promoción es la que lo nombra o, si ninguna, la
 * primera antes del próximo torneo. Sin `proximo`, lo que sigue es la edición que viene.
 */
async function loQueSigue(fase) {
  const fases = ordenarFases(await Fase.find({ temporada: fase.temporada }).select('nombre tipo orden estado faseOrigenA fechaInicio').lean());
  const despues = fases.slice(fases.findIndex((f) => String(f._id) === String(fase._id)) + 1);
  const proximo = despues.findIndex((f) => f.tipo === 'liga');
  const promocion = fases.find((f) => f.tipo === 'promocion' && String(f.faseOrigenA ?? '') === String(fase._id))
    ?? (proximo < 0 ? despues : despues.slice(0, proximo)).find((f) => f.tipo === 'promocion' && !f.faseOrigenA) ?? null;
  return { promocion, proximo: despues[proximo] ?? null };
}

async function datosDe(fase) {
  const { tabla, sigueEmpatado } = await StandingsService.leerTabla(fase._id);
  const filas = tabla.filter((p) => p.participacionTemporada?.equipo && p.division).map((p) => ({
    equipo: String(p.participacionTemporada.equipo), division: p.division, posicion: p.posicionRelativa, fila: p,
  }));
  const inscripciones = await ParticipacionTemporada.find({ temporada: fase.temporada }).select('equipo estado').lean();
  const { promocion, proximo } = await loQueSigue(fase);
  const partidos = promocion
    ? await Partido.find({ fase: promocion._id, estado: { $ne: 'cancelado' } }).sort({ fecha: 1, _id: 1 })
      .select('equipoLocal equipoVisitante marcadorLocal marcadorVisitante estado').lean()
    : [];
  const enTabla = new Set(filas.map((f) => f.equipo));
  const conEstado = (activo) => inscripciones.filter((i) => (i.estado === 'activo') === activo).map((i) => String(i.equipo));
  return {
    filas,
    inscripcionDe: new Map(inscripciones.map((i) => [String(i.equipo), i._id])),
    nuevos: conEstado(true).filter((e) => !enTabla.has(e)),
    promocion,
    proximo,
    bajas: conEstado(false),
    partidos: partidos.map((p) => ({
      local: String(p.equipoLocal ?? ''), visitante: String(p.equipoVisitante ?? ''),
      marcadorLocal: p.marcadorLocal ?? 0, marcadorVisitante: p.marcadorVisitante ?? 0, jugado: p.estado === 'finalizado',
    })),
    empatados: (a, b) => sigueEmpatado(a.fila, b.fila),
  };
}

async function buscarFase(faseId) {
  const fase = await Fase.findById(faseId).select('temporada tipo estado configuracion.movimientos cambioDivisiones').lean();
  if (!fase) throw new ReglasError(404, 'No encontramos ese torneo.');
  if (fase.tipo !== 'liga') throw new ReglasError(400, 'Sólo hay ascensos y descensos en un torneo con tabla.');
  return fase;
}

const nombresDe = async (ids) => new Map((await Equipo.find({ _id: { $in: ids } }).select('nombre').lean()).map((e) => [String(e._id), e.nombre]));

/** El cálculo, más los equipos nuevos, que entran por abajo salvo que la regla diga otra cosa. */
async function calcular(fase, bajas) {
  const datos = await datosDe(fase);
  const reglas = fase.configuracion.movimientos;
  const resultado = calcularMovimientos({ ...datos, bajas: [...datos.bajas, ...bajas], reglas });
  const ultima = resultado.divisiones.at(-1);
  // Entre años, los nuevos se suman al armar la edición; acá sólo importan para el próximo torneo.
  if (datos.proximo && ultima && reglas.entranNuevos === 'cada_torneo') {
    for (const equipo of datos.nuevos.filter((e) => !bajas.includes(e))) {
      const solo = reglas.divisionNuevos === 'mas_baja';
      resultado.equipos.push({
        equipo, de: null, a: solo ? ultima.nombre : null, cambio: solo ? 'nuevo' : 'a_definir',
        motivo: solo ? 'Nuevo' : 'Nuevo: elegí su división',
      });
      if (solo) ultima.quedan += 1;
    }
  }
  const nombres = await nombresDe(resultado.equipos.map((e) => e.equipo));
  for (const e of resultado.equipos) e.nombre = nombres.get(e.equipo) ?? null;
  return { datos, resultado };
}

/**
 * A dónde iría cada equipo con la tabla de ahora. No escribe nada. `reglas: null`: el torneo no las
 * tiene. `bajas`: equipos que avisaron que no siguen y todavía figuran inscriptos.
 */
export async function verMovimientos(faseId, { bajas = [] } = {}) {
  const fase = await buscarFase(faseId);
  const reglas = fase.configuracion?.movimientos ?? null;
  const pendientes = await Partido.countDocuments({ fase: faseId, estado: { $in: ['programado', 'en_juego'] } });
  const base = { reglas, tablaCerrada: fase.estado === 'finalizada', partidosPendientes: pendientes, confirmado: fase.cambioDivisiones ?? null };
  if (!reglas) return { ...base, proximo: null, resultado: null };
  const { datos, resultado } = await calcular(fase, bajas);
  return { ...base, proximo: datos.proximo && { _id: datos.proximo._id, nombre: datos.proximo.nombre }, resultado };
}

/**
 * Al cerrar la tabla, arma los partidos de promoción. Sin fecha confirmada, como el resto del fixture.
 * @returns {Promise<{ partidos: number, aviso: string|null }|null>} null: este torneo no lleva promoción
 */
export async function armarPromocion({ faseId, uid }) {
  const fase = await Fase.findById(faseId).select('temporada tipo estado configuracion.movimientos').lean();
  if (fase?.tipo !== 'liga' || !fase.configuracion?.movimientos?.promocion) return null;
  const { datos, resultado } = await calcular(fase, []);
  const { promocion } = datos;
  if (!resultado.promocion.length) return null;
  if (!promocion) return { partidos: 0, aviso: 'No hay una fase de promoción: creala para poder armar los partidos.' };
  return enFila(String(promocion._id), async () => {
    const ya = await Partido.find({ fase: promocion._id, estado: { $ne: 'cancelado' } }).select('equipoLocal equipoVisitante').lean();
    const par = (a, b) => [String(a), String(b)].sort().join('/');
    if (ya.length) {
      const estan = new Set(ya.map((p) => par(p.equipoLocal, p.equipoVisitante)));
      const iguales = resultado.promocion.every((c) => estan.has(par(c.arriba, c.abajo)));
      return { partidos: 0, aviso: iguales ? null : `${promocion.nombre} ya tenía otros partidos y no los cambiamos. Revisalos a mano.` };
    }
    const enJuego = new Set(resultado.promocion.flatMap((c) => [c.arriba, c.abajo]));
    if (resultado.empates.some((e) => e.equipos.some((x) => enJuego.has(x)))) {
      return { partidos: 0, aviso: 'Hay equipos empatados en todo y eso cambia quién juega la promoción. Decidí el orden y armá los partidos a mano.' };
    }
    const temporada = await Temporada.findById(fase.temporada).populate('competencia', 'modalidad categoria').lean();
    const pf = new Map();
    for (const equipo of enJuego) {
      const participacionTemporada = datos.inscripcionDe.get(equipo);
      pf.set(equipo, (await ParticipacionFase.findOneAndUpdate(
        { fase: promocion._id, participacionTemporada }, { $setOnInsert: { fase: promocion._id, participacionTemporada } }, { upsert: true, new: true }).lean())._id);
    }
    const partidos = await guardarPartidos(resultado.promocion.map(({ arriba, abajo }) => ({
      competencia: temporada.competencia._id, temporada: temporada._id, fase: promocion._id, estado: 'programado', creadoPor: uid,
      modalidad: temporada.competencia.modalidad, categoria: temporada.competencia.categoria,
      fecha: promocion.fechaInicio ?? new Date(), fechaConfirmada: false,
      equipoLocal: arriba, equipoVisitante: abajo, participacionFaseLocal: pf.get(arriba), participacionFaseVisitante: pf.get(abajo),
    })), { uid });
    return { partidos: partidos.length, aviso: null };
  });
}

const listaDe = (v, que) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 128) throw new ReglasError(400, `La lista de ${que} no es válida.`);
  return v;
};

/**
 * La organización confirma el cambio. Con otro torneo en la temporada, arma sus divisiones; si no,
 * queda guardado para la edición siguiente. Se puede repetir mientras lo que sigue no tenga partidos.
 * @param {{ bajas?: string[], ubicaciones?: { equipo: string, division: string }[] }} p.body
 *   `ubicaciones`: lo que la organización corrige a mano, y lo que quedó a definir.
 */
export async function confirmarMovimientos({ faseId, body = {}, uid }) {
  const fase = await buscarFase(faseId);
  if (!fase.configuracion?.movimientos) throw new ReglasError(409, 'Primero elegí las reglas de ascenso y descenso de este torneo.', 'SIN_REGLAS');
  if (fase.estado !== 'finalizada') throw new ReglasError(409, 'Primero cerrá la tabla de este torneo.', 'TABLA_ABIERTA');

  const bajas = listaDe(body.bajas, 'bajas').map(String);
  const aMano = new Map(listaDe(body.ubicaciones, 'ubicaciones').map((u) => [String(u?.equipo), u?.division]));
  const { datos, resultado } = await calcular(fase, bajas);
  const divisiones = resultado.divisiones.map((d) => d.nombre);
  for (const [equipo, division] of aMano) {
    if (!datos.inscripcionDe.has(equipo)) throw new ReglasError(400, 'Hay un equipo que no está inscripto.');
    if (!divisiones.includes(division)) throw new ReglasError(400, 'Hay una división que no existe en este torneo.');
  }

  const equipos = resultado.equipos.map(({ equipo, de, a, motivo, cambio }) =>
    (aMano.has(equipo) && aMano.get(equipo) !== a ? { equipo, de, a: aMano.get(equipo), motivo: 'Ubicado por la organización', cambio: null } : { equipo, de, a, motivo, cambio }));
  for (const [equipo, division] of aMano) {
    if (!equipos.some((e) => e.equipo === equipo)) equipos.push({ equipo, de: null, a: division, motivo: 'Ubicado por la organización', cambio: null });
  }
  const sinDefinir = equipos.filter((e) => e.cambio === 'a_definir').map((e) => e.equipo);
  if (sinDefinir.length) throw Object.assign(new ReglasError(409, 'Hay equipos sin división: falta la promoción o elegir dónde van.', 'A_DEFINIR'), { afectados: sinDefinir });
  // Un empate que cambia el destino lo resuelve la organización, no el orden en que salió la tabla.
  const empatados = resultado.empates.flatMap((e) => e.equipos).filter((e) => !aMano.has(e));
  if (empatados.length) throw Object.assign(new ReglasError(409, 'Hay equipos empatados en todo: elegí a qué división va cada uno.', 'EMPATE'), { afectados: empatados });

  const siguen = equipos.filter((e) => e.a);
  const { proximo } = datos;
  const cambio = { por: uid, en: new Date(), equipos: equipos.map(({ equipo, de, a, motivo }) => ({ equipo, de, a, motivo })) };
  await enFila(String(proximo?._id ?? faseId), async () => {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        if (proximo) {
          if (await Partido.exists({ fase: proximo._id, estado: { $ne: 'cancelado' } }).session(session)) {
            throw new ReglasError(409, `${proximo.nombre} ya tiene partidos armados, así que no cambiamos sus divisiones.`, 'YA_TIENE_PARTIDOS');
          }
          const inscriptos = siguen.map((e) => ({ id: datos.inscripcionDe.get(e.equipo), division: e.a }));
          await ParticipacionFase.deleteMany({ fase: proximo._id, participacionTemporada: { $nin: inscriptos.map((i) => i.id) } }, { session });
          await ParticipacionFase.bulkWrite(inscriptos.map(({ id, division }) => ({
            updateOne: { filter: { fase: proximo._id, participacionTemporada: id }, update: { $set: { division } }, upsert: true },
          })), { session });
        }
        await Fase.updateOne({ _id: faseId }, { $set: { cambioDivisiones: cambio } }, { session });
      });
    } finally {
      await session.endSession();
    }
  });
  return { proximo: proximo && { _id: proximo._id, nombre: proximo.nombre }, equipos: cambio.equipos, lugaresSinCubrir: resultado.lugaresSinCubrir };
}

/**
 * Con qué división arranca cada equipo la edición siguiente: lo confirmado o, si no, lo que da la tabla.
 * null: ese torneo no tiene reglas cargadas.
 */
export async function divisionesParaLaSiguiente(faseId) {
  const { reglas, resultado, confirmado, tablaCerrada, partidosPendientes } = await verMovimientos(faseId);
  if (!reglas) return null;
  const antes = new Map(resultado.divisiones.map((d, i) => [d.nombre, i]));
  const equipos = (confirmado?.equipos ?? resultado.equipos).map((e) => {
    const salto = e.a && e.de ? antes.get(e.a) - antes.get(e.de) : 0;
    const aDefinir = !confirmado && e.cambio === 'a_definir';
    return {
      equipo: String(e.equipo), noSigue: !e.a && !aDefinir, aDefinir, motivo: e.motivo,
      zona: e.a ?? e.de, cambio: salto < 0 ? 'asciende' : salto > 0 ? 'desciende' : null,
    };
  });
  return { equipos, confirmado: !!confirmado, tablaCerrada, partidosPendientes };
}

/**
 * ¿Un equipo nuevo tiene que esperar para entrar a este torneo? null: puede entrar. Sólo en torneos con
 * reglas de ascenso. La organización puede sumarlo igual: quien llama decide si pregunta o lo deja afuera.
 */
export async function tieneQueEsperar({ faseId, participacionTemporada, session = null }) {
  const fase = await Fase.findById(faseId).select('nombre tipo temporada configuracion.movimientos').session(session).lean();
  const reglas = fase?.tipo === 'liga' ? fase.configuracion?.movimientos : null;
  if (!reglas) return null;
  const empezo = async (fases) => !!(await Partido.exists({ fase: { $in: fases }, estado: { $in: ['en_juego', 'finalizado'] } }).session(session));
  const soloAlInicio = reglas.entranNuevos === 'inicio_de_anio';
  if (await empezo([fase._id])) {
    const { proximo } = await loQueSigue(fase);
    return `${fase.nombre} ya empezó. Los equipos nuevos entran en ${soloAlInicio || !proximo ? 'la próxima edición' : proximo.nombre}.`;
  }
  if (!soloAlInicio) return null;
  // Uno que ya jugó otro torneo de este año no es nuevo.
  const otras = (await Fase.find({ temporada: fase.temporada, tipo: 'liga', _id: { $ne: fase._id } }).select('_id').session(session).lean()).map((f) => f._id);
  if (await ParticipacionFase.exists({ participacionTemporada, fase: { $in: otras } }).session(session)) return null;
  return (await empezo(otras)) ? 'El año ya empezó y, según las reglas, los equipos nuevos entran sólo al principio: les toca la próxima edición.' : null;
}

const destinoEnTexto = (e) => e?.a ?? (e?.cambio === 'a_definir' ? 'promoción' : null);

/** Avisa a quienes administran cada equipo que sigue en el torneo: qué cambió y, si le toca, a dónde va ahora. */
function avisarCambio({ faseId, antes, reglas, movidos, equipos, uid }) {
  avisarSinBloquear(async () => {
    const fase = await Fase.findById(faseId).select('nombre temporada')
      .populate({ path: 'temporada', select: 'competencia', populate: { path: 'competencia', select: 'nombre' } }).lean();
    const torneo = [fase?.temporada?.competencia?.nombre, fase?.nombre].filter(Boolean).join(', ');
    const cambio = textoCambioDeReglas(antes, reglas);
    for (const equipo of equipos) {
      const m = movidos.find((e) => e.equipo === equipo);
      const lugar = (d) => (d === 'promoción' ? 'jugaba la promoción' : `iba a ${d}`);
      const efecto = antes && m?.antes && m?.despues
        ? ` Con la tabla de hoy, ${m.nombre ?? 'tu equipo'} ${lugar(m.antes)} y ahora ${m.despues === 'promoción' ? 'juega la promoción' : `va a ${m.despues}`}.` : '';
      await crear(await adminsDelEquipo(equipo, 'team.*'), {
        tipo: 'reglas-cambiadas', titulo: `${antes ? 'Cambiaron las' : 'Hay'} reglas de ascenso: ${torneo}`.slice(0, 160),
        mensaje: `${cambio}${efecto}`.slice(0, 500), link: '/competencias', app: 'dt', entidad: 'fase', entidadId: faseId, excluir: [uid],
      });
    }
  });
}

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
  let movidos = [];
  if (empezado) {
    const despues = calcularMovimientos({ ...datos, reglas }).equipos;
    const previo = new Map((antes ? calcularMovimientos({ ...datos, reglas: antes }).equipos : []).map((e) => [e.equipo, e]));
    const nombres = await nombresDe(datos.filas.map((f) => f.equipo));
    movidos = despues
      .map((e) => ({ equipo: e.equipo, nombre: nombres.get(e.equipo) ?? null, antes: antes ? destinoEnTexto(previo.get(e.equipo)) : e.de, despues: destinoEnTexto(e) }))
      .filter((e) => e.antes !== e.despues);
  }
  if (empezado && body?.confirmar !== true) {
    throw Object.assign(new ReglasError(409, 'El torneo ya empezó: cambiar las reglas ahora puede perjudicar a un equipo. Confirmá si querés hacerlo igual.', 'CONFIRMAR'), { afectados: movidos });
  }
  await Fase.updateOne({ _id: faseId }, {
    $set: { 'configuracion.movimientos': reglas },
    ...(empezado ? { $push: { cambiosDeReglas: { por: uid, en: new Date(), antes, despues: reglas } } } : {}),
  }, { runValidators: true });
  if (empezado) {
    const seBajaron = new Set(datos.bajas);
    avisarCambio({ faseId, antes, reglas, movidos, equipos: datos.filas.map((f) => f.equipo).filter((e) => !seBajaron.has(e)), uid });
  }
  return { reglas, cambio: true };
}
