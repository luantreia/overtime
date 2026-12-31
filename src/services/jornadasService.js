// services/jornadasService.js
//
// Una jornada es un día de cancha con partidos de varias competencias. Es una Actividad de tipo
// 'jornada' con `programa`; sus partidos la apuntan con `Partido.actividad` y guardan su propia hora y
// cancha, así que se ven en todos lados como cualquier partido con fecha.
import mongoose from 'mongoose';
import Actividad from '../models/Actividad/Actividad.js';
import AsignacionPartido from '../models/Partido/AsignacionPartido.js';
import DesignacionArbitral from '../models/Partido/DesignacionArbitral.js';
import Partido from '../models/Partido/Partido.js';
import Temporada from '../models/Competencia/Temporada.js';
import Fase from '../models/Competencia/Fase.js';
import '../models/Competencia/Competencia.js';
import '../models/Equipo/Equipo.js';
import '../models/Usuario.js';
import MiembroOrganizacion from '../models/Organizacion/MiembroOrganizacion.js';
import Sede from '../models/Sede/Sede.js';
import { CUERPO_ARBITRAL, NOMBRE_ROL_PARTIDO, ROLES_ARBITRO } from '../constants/matchPermissions.js';
import { esSoloDia, textoArbitrajeJornada, textoJornadaEquipo } from '../utils/avisosPuros.js';
import { claveLugar } from '../utils/lugarPartido.js';
import { numeroDeFecha } from '../utils/rondas.js';
import { avisarAsignados, ventanaDeAcceso } from './cuerpoArbitralService.js';
import { esAdminDeOrganizacion } from './orgPermissionService.js';
import { competenciasQueReparte } from './arbitrosService.js';
import { sortearFase } from './designacionArbitralService.js';
import { impedimentoDeJornada } from './impedimentosJornadaService.js';
import { actividadesEnSedes } from './ocupacionSedeService.js';
import { adminsDelEquipo, avisarSinBloquear, crear as crearAviso } from './notificacionService.js';

const HORA = 3600000;
const ROLES = Object.keys(CUERPO_ARBITRAL);
const SE_PUEDE_MOVER = ['programado', 'suspendido'];
const MAX_PENDIENTES = 400;
const MAX_PARTIDOS = 80;

const falla = (status, mensaje) => Object.assign(new Error(mensaje), { status });
const id = (x) => String(x?._id ?? x ?? '');
const esId = (v) => typeof v === 'string' && mongoose.isObjectIdOrHexString(v);

// --- Quién ---

/** Los partidos que esta persona puede programar para la organización. */
async function alcanceDe({ organizacionId, user }) {
  if (!esId(organizacionId)) throw falla(400, 'Elegí la organización');
  const { ids, recibidas } = await competenciasQueReparte({ organizacionId, uid: user.uid, rol: user.rol });
  if (!ids.length && !recibidas.length) throw falla(403, 'No tenés permiso para armar jornadas de esta organización');
  const competencias = new Set(ids.map(String));
  const temporadas = new Set(recibidas.map(String));
  return {
    filtro: { $or: [{ competencia: { $in: ids } }, { temporada: { $in: recibidas } }] },
    esPropio: (p) => competencias.has(id(p.competencia)) || temporadas.has(id(p.temporada)),
  };
}

async function traer(jornadaId, user) {
  const jornada = await Actividad.findOne({ _id: jornadaId, tipo: 'jornada', organizacion: { $ne: null } });
  if (!jornada) throw falla(404, 'Esa jornada ya no existe');
  const alcance = await alcanceDe({ organizacionId: id(jornada.organizacion), user });
  if (!jornada.programa) { // cargada antes de que existiera el programa
    jornada.programa = { lugares: [{ sede: jornada.sede, ubicacion: jornada.ubicacion, canchas: [] }] };
    await jornada.save();
  }
  return { jornada, alcance };
}

// --- Datos de la jornada ---

const NUEVA = { minutosPorPartido: 40, lugares: [], nombre: '' };
const nombresDe = (lugares) => lugares.map((l) => l.ubicacion).filter(Boolean);
const enTexto = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs.at(-1)}` : xs[0] ?? '');
/** Lo que muestra la actividad en público. Con varias sedes no es de ninguna: van los nombres. */
const lugarDeLaActividad = (lugares) => ({ sede: lugares.length === 1 ? lugares[0].sede : null, ubicacion: enTexto(nombresDe(lugares)) });

async function lugaresValidos(crudos) {
  if (!Array.isArray(crudos) || !crudos.length || crudos.length > 6) throw falla(400, 'Elegí al menos una sede');
  const lugares = [];
  for (const l of crudos) {
    const nombres = l?.canchas ?? [];
    if (!Array.isArray(nombres) || nombres.length > 12 || nombres.some((c) => typeof c !== 'string' || !c.trim())) throw falla(400, 'Revisá las canchas');
    const canchas = [...new Set(nombres.map((c) => c.trim().slice(0, 60)))];
    let ubicacion = String(l?.ubicacion ?? '').trim().slice(0, 200);
    let sede = null;
    if (l?.sede) {
      sede = mongoose.isValidObjectId(id(l.sede)) ? await Sede.findById(id(l.sede)).select('nombre canchas').lean() : null;
      if (!sede) throw falla(400, 'No encontramos esa sede');
      const ajena = sede.canchas?.length ? canchas.find((c) => !sede.canchas.includes(c)) : null;
      if (ajena) throw falla(400, `La cancha "${ajena}" no es de ${sede.nombre}`);
      ubicacion = sede.nombre;
    }
    const lugar = { sede: sede?._id ?? null, ubicacion, canchas, desde: Number.isInteger(l?.desde) ? l.desde : null };
    if (crudos.length > 1 && !claveLugar(lugar)) throw falla(400, 'Con más de una sede, elegí cuál es cada una');
    if (lugares.some((x) => claveLugar(x) === claveLugar(lugar))) throw falla(400, `${ubicacion} está dos veces. Sumale canchas en vez de repetirla.`);
    lugares.push(lugar);
  }
  return lugares;
}

async function datosValidos(body, actual = null) {
  const antes = actual ? { ...actual.toObject(), ...actual.programa.toObject() } : NUEVA;
  const d = { ...antes, ...Object.fromEntries(Object.entries(body ?? {}).filter(([, v]) => v !== undefined)) };
  const inicio = new Date(d.fechaInicio);
  if (!d.fechaInicio || Number.isNaN(+inicio)) throw falla(400, 'Elegí el día y la hora en que empieza');
  const minutosPorPartido = Number(d.minutosPorPartido);
  if (!Number.isInteger(minutosPorPartido) || minutosPorPartido < 5 || minutosPorPartido > 240) throw falla(400, 'Cada partido tiene que ocupar entre 5 y 240 minutos');
  const lugares = body?.lugares === undefined && actual ? d.lugares.map((l, desde) => ({ ...l, desde })) : await lugaresValidos(d.lugares);
  return { nombre: String(d.nombre ?? '').trim().slice(0, 100) || 'Jornada', inicio, minutosPorPartido, lugares };
}

export async function crear({ body, user }) {
  await alcanceDe({ organizacionId: body?.organizacion, user });
  const d = await datosValidos(body);
  return Actividad.create({
    nombre: d.nombre, tipo: 'jornada', organizacion: body.organizacion, ...lugarDeLaActividad(d.lugares),
    fechaInicio: d.inicio, fechaFin: new Date(+d.inicio + d.minutosPorPartido * 60000),
    programa: { minutosPorPartido: d.minutosPorPartido, lugares: d.lugares },
    creadoPor: user.uid, administradores: [user.uid],
  });
}

/** Con esta marca, el cambio de hora no manda un aviso suelto por partido: se avisa todo junto. */
async function guardarPartido(partido) {
  partido.$locals.avisoArbitralAparte = true;
  await partido.save();
}
/** Las 21:00 de Argentina son medianoche UTC exacta, que en un partido quiere decir «sin hora». */
const conHora = (fecha) => (esSoloDia(fecha) ? new Date(+fecha + 1000) : fecha);

async function ajustarFin(jornadaId) {
  const [j, ultimo] = await Promise.all([
    Actividad.findById(jornadaId).select('fechaInicio programa').lean(),
    Partido.findOne({ actividad: jornadaId }).sort({ fecha: -1 }).select('fecha').lean(),
  ]);
  const dura = j.programa.minutosPorPartido * 60000;
  await Actividad.updateOne({ _id: jornadaId }, { $set: { fechaFin: new Date(Math.max(+j.fechaInicio, +(ultimo?.fecha ?? 0)) + dura) } });
}

/**
 * Cambiar el día o una sede mueve también a sus partidos: es lo que se hace cuando se posterga por
 * lluvia. `desde` dice cuál de los lugares anteriores es cada uno; el que falta tiene que estar vacío.
 */
export async function editar({ jornadaId, body, user }) {
  const { jornada, alcance } = await traer(jornadaId, user);
  const d = await datosValidos(body, jornada);
  const corre = +d.inicio - +jornada.fechaInicio;
  const previos = jornada.toObject().programa.lugares;
  const enLugar = await Partido.find({ actividad: jornadaId, estado: { $ne: 'cancelado' } }).select('sede ubicacion estado').lean();
  const pasaA = previos.map((l, i) => {
    const nuevo = d.lugares.find((x) => (x.desde === null ? claveLugar(x) === claveLugar(l) : x.desde === i));
    const suyos = enLugar.filter((p) => claveLugar(p) === claveLugar(l));
    if (!nuevo && suyos.length) throw falla(409, `Todavía hay partidos en ${l.ubicacion || 'esa sede'}. Pasalos a otra antes de quitarla.`);
    if (nuevo && claveLugar(nuevo) !== claveLugar(l) && suyos.some((p) => !SE_PUEDE_MOVER.includes(p.estado))) throw falla(409, `Ya se jugaron partidos en ${l.ubicacion || 'esa sede'}: no se puede cambiar por otra`);
    return nuevo;
  });
  const cambianLugares = JSON.stringify(d.lugares.map((l) => [claveLugar(l), l.canchas])) !== JSON.stringify(previos.map((l) => [claveLugar(l), l.canchas]));
  if (corre || cambianLugares) {
    const partidos = await Partido.find({ actividad: jornadaId, estado: { $in: SE_PUEDE_MOVER } });
    if (partidos.some((p) => !alcance.esPropio(p))) throw falla(403, 'Hay partidos de una competencia que no manejás: no podés mover toda la jornada');
    if (corre && await Partido.exists({ actividad: jornadaId, estado: { $nin: SE_PUEDE_MOVER } })) throw falla(409, 'Ya empezó a jugarse: para cambiar de día los que faltan, pasalos a otra jornada');
    for (const p of partidos) {
      if (corre) p.fecha = conHora(new Date(+p.fecha + corre));
      if (corre) p.set({ fechaConfirmada: true, estado: 'programado' });
      const i = previos.findIndex((l) => claveLugar(l) === claveLugar(p));
      if (i >= 0) {
        const { sede, ubicacion, canchas } = pasaA[i];
        p.set({ sede, ubicacion, cancha: canchas.includes(p.cancha) ? p.cancha : canchas[Math.max(0, previos[i].canchas.indexOf(p.cancha))] ?? null });
      }
      await guardarPartido(p);
    }
  }
  jornada.set({ nombre: d.nombre, fechaInicio: d.inicio, ...lugarDeLaActividad(d.lugares) });
  jornada.programa.set({ minutosPorPartido: d.minutosPorPartido, lugares: d.lugares, revision: jornada.programa.revision + 1 });
  jornada.fechaFin = new Date(+d.inicio + d.minutosPorPartido * 60000);
  await jornada.save();
  await ajustarFin(jornadaId);
}

// --- Lo que se ve ---

const POBLAR = [
  { path: 'equipoLocal', select: 'nombre' }, { path: 'equipoVisitante', select: 'nombre' },
  { path: 'competencia', select: 'nombre modalidad categoria' }, { path: 'temporada', select: 'nombre' },
  { path: 'fase', select: 'nombre configuracion.arbitraje' }, { path: 'actividad', select: 'nombre' },
];
const CAMPOS = 'fecha fechaConfirmada jornada estado etapa grupo cancha sede ubicacion actividad equipoLocal equipoVisitante competencia temporada fase nombrePartido condicional marcadorLocal marcadorVisitante';

const equipo = (e) => (e ? { _id: id(e), nombre: e.nombre ?? 'Equipo' } : null);
const sinFecha = (p) => p.fechaConfirmada === false || /a confirmar/i.test(p.jornada ?? '');
const motivoDe = (p) => {
  if (p.estado === 'suspendido') return 'suspendido';
  if (sinFecha(p)) return 'sin_fecha';
  return +new Date(p.fecha) < Date.now() - (esSoloDia(p.fecha) ? 36 : 6) * HORA ? 'no_jugado' : 'con_fecha';
};

async function presentar(partidos, alcance) {
  const ids = partidos.map((p) => p._id);
  const [asignadas, designadas] = await Promise.all([
    AsignacionPartido.find({ partido: { $in: ids }, estado: 'activa', rol: { $in: ROLES } }).populate('usuarioId', 'nombre').lean(),
    DesignacionArbitral.find({ partido: { $in: ids } }).populate('equipo', 'nombre').lean(),
  ]);
  const por = (lista) => {
    const m = new Map();
    lista.forEach((x) => m.set(id(x.partido), [...(m.get(id(x.partido)) ?? []), x]));
    return (p) => m.get(id(p)) ?? [];
  };
  const [personasDe, equiposDe] = [por(asignadas), por(designadas)];
  return partidos.map((p) => ({
    _id: id(p),
    fecha: p.fecha,
    estado: p.estado,
    marcador: [p.marcadorLocal ?? 0, p.marcadorVisitante ?? 0],
    local: equipo(p.equipoLocal),
    visitante: equipo(p.equipoVisitante),
    competencia: { _id: id(p.competencia), nombre: p.competencia?.nombre ?? 'Sin competencia', modalidad: p.competencia?.modalidad ?? null, categoria: p.competencia?.categoria ?? null },
    temporada: p.temporada?.nombre ?? null,
    fase: p.fase ? { _id: id(p.fase), nombre: p.fase.nombre ?? '', conRegla: !!p.fase.configuracion?.arbitraje?.equipos?.length } : null,
    etapa: p.etapa ?? null,
    /** La «Fecha 2» de su competencia, que no es la jornada. */
    numeroFecha: numeroDeFecha(p.jornada),
    grupo: p.grupo ?? null,
    cancha: p.cancha ?? null,
    sede: p.sede ? id(p.sede) : null,
    ubicacion: p.ubicacion ?? '',
    propio: alcance.esPropio(p),
    motivo: motivoDe(p),
    enJornada: p.actividad?.nombre ?? null,
    personas: personasDe(p).filter((a) => a.usuarioId?._id)
      .sort((a, b) => ROLES.indexOf(a.rol) - ROLES.indexOf(b.rol))
      .map((a) => ({ usuarioId: id(a.usuarioId), nombre: a.usuarioId.nombre || 'Sin nombre', rol: a.rol, puesto: NOMBRE_ROL_PARTIDO[a.rol], equipo: a.equipo ? id(a.equipo) : null })),
    arbitran: equiposDe(p).filter((d) => d.equipo).map((d) => ({ ...equipo(d.equipo), pide: d.puestos.reduce((n, x) => n + x.cantidad, 0), anotados: personasDe(p).filter((a) => id(a.equipo) === id(d.equipo)).length })),
  }));
}

/** Sin jugar, de temporadas abiertas: los que no tienen fecha, los que no se jugaron y los que ya tienen otra. */
async function sinJugar(alcance, jornadaId = null) {
  const abiertas = await Temporada.find({
    _id: { $in: await Partido.distinct('temporada', { ...alcance.filtro, estado: { $in: SE_PUEDE_MOVER } }) }, estado: { $ne: 'finalizada' },
  }).distinct('_id');
  return { ...alcance.filtro, temporada: { $in: abiertas }, estado: { $in: SE_PUEDE_MOVER }, condicional: { $ne: true }, isRanked: { $ne: true }, ...(jornadaId ? { actividad: { $ne: jornadaId } } : {}) };
}

export async function detalle({ jornadaId, user }) {
  const { jornada, alcance } = await traer(jornadaId, user);
  const [propios, pendientes] = await Promise.all([
    Partido.find({ actividad: jornadaId }).select(CAMPOS).populate(POBLAR).sort({ fecha: 1, cancha: 1 }).lean(),
    // Primero los que quedaron de antes; el fixture se guarda en el orden en que se juega.
    Partido.find(await sinJugar(alcance, jornadaId)).select(CAMPOS).populate(POBLAR).sort({ fecha: 1, _id: 1 }).limit(MAX_PENDIENTES).lean(),
  ]);
  const programa = await presentar(propios, alcance);
  const porJugar = await presentar(pendientes, alcance);

  // Lo demás que pasa ese día: en la misma sede, o con los mismos equipos o árbitros.
  const inicio = +jornada.fechaInicio;
  const equipos = [...new Set([...propios, ...pendientes].flatMap((p) => [p.equipoLocal, p.equipoVisitante]).filter(Boolean).map(id))];
  const personas = [...new Set([...programa, ...porJugar].flatMap((p) => p.personas.map((x) => x.usuarioId)))];
  const [desde, hasta] = [new Date(inicio - 12 * HORA), new Date(inicio + 30 * HORA)];
  const [delDia, actividades] = await Promise.all([
    Partido.find({
      fecha: { $gt: desde, $lt: hasta },
      fechaConfirmada: { $ne: false }, estado: { $in: ['programado', 'en_juego'] }, actividad: { $ne: jornada._id },
    }).select(CAMPOS).populate(POBLAR).limit(500).lean(),
    actividadesEnSedes({ sedes: jornada.programa.lugares.map((l) => l.sede).filter(Boolean), organizacionId: id(jornada.organizacion), desde, hasta }),
  ]);
  const deOtros = (await presentar(delDia.filter((p) => !esSoloDia(p.fecha)), alcance)).filter((p) =>
    (p.sede && jornada.programa.lugares.some((l) => id(l.sede) === p.sede)) || [p.local, p.visitante].some((e) => e && equipos.includes(e._id))
    || p.arbitran.some((e) => equipos.includes(e._id)) || p.personas.some((x) => personas.includes(x.usuarioId)));

  return {
    jornada: {
      _id: id(jornada), nombre: jornada.nombre, fechaInicio: jornada.fechaInicio, fechaFin: jornada.fechaFin,
      lugares: jornada.programa.lugares.map((l) => ({ sede: l.sede ? id(l.sede) : null, ubicacion: l.ubicacion, canchas: l.canchas })),
      minutosPorPartido: jornada.programa.minutosPorPartido, revision: jornada.programa.revision,
      sinAvisar: (await cambiosSinAvisar(jornada)).cantidad, avisadaEn: jornada.programa.avisadaEn,
    },
    programa,
    porJugar,
    hayMas: pendientes.length === MAX_PENDIENTES,
    ocupado: deOtros,
    actividades,
  };
}

export async function listar({ organizacionId, user }) {
  const alcance = await alcanceDe({ organizacionId, user });
  const [jornadas, pendientes] = await Promise.all([
    Actividad.find({ organizacion: organizacionId, tipo: 'jornada' }).select('nombre fechaInicio fechaFin sede ubicacion programa.avisado').populate('sede', 'nombre').sort({ fechaInicio: -1 }).limit(100).lean(),
    Partido.find(await sinJugar(alcance)).select('fecha fechaConfirmada jornada estado').lean(),
  ]);
  const partidos = await Partido.find({ actividad: { $in: jornadas.map((j) => j._id) } }).select('actividad estado competencia').populate('competencia', 'nombre modalidad categoria').lean();
  const conPrincipal = new Set((await AsignacionPartido.find({ partido: { $in: partidos.map((p) => p._id) }, estado: 'activa', rol: 'arbitro' }).distinct('partido')).map(String));
  // Sólo cuentan las que no pasaron: cambiosSinAvisar no consulta nada por las demás.
  const sinAvisar = new Map(await Promise.all(jornadas.map(async (j) => [id(j), j.programa ? (await cambiosSinAvisar(j)).cantidad : 0])));
  const cuenta = (m) => pendientes.filter((p) => motivoDe(p) === m).length;
  return {
    sinFecha: cuenta('sin_fecha'),
    atrasados: cuenta('no_jugado') + cuenta('suspendido'),
    jornadas: jornadas.map((j) => {
      const suyos = partidos.filter((p) => id(p.actividad) === id(j));
      const categorias = new Map();
      suyos.forEach((p) => {
        const nombre = [p.competencia?.modalidad, p.competencia?.categoria].filter(Boolean).join(' ') || p.competencia?.nombre || 'Otros';
        categorias.set(nombre, (categorias.get(nombre) ?? 0) + 1);
      });
      return {
        _id: id(j), nombre: j.nombre, fechaInicio: j.fechaInicio, fechaFin: j.fechaFin, lugar: j.sede?.nombre ?? j.ubicacion ?? '',
        partidos: suyos.length,
        enPie: suyos.filter((p) => !['suspendido', 'cancelado'].includes(p.estado)).length,
        sinAvisar: sinAvisar.get(id(j)),
        jugados: suyos.filter((p) => p.estado === 'finalizado').length,
        sinPrincipal: suyos.filter((p) => p.estado === 'programado' && !conPrincipal.has(id(p))).length,
        categorias: [...categorias].map(([nombre, cantidad]) => ({ nombre, cantidad })),
      };
    }),
  };
}

// --- El programa ---

/** Deja la jornada con estos partidos, a estas horas. Los que ya no están vuelven a quedar sin fecha. */
export async function guardarPrograma({ jornadaId, partidos: pedidos, revision, user }) {
  const { jornada, alcance } = await traer(jornadaId, user);
  if (!Array.isArray(pedidos) || pedidos.length > MAX_PARTIDOS) throw falla(400, `Una jornada puede tener hasta ${MAX_PARTIDOS} partidos`);
  const porId = new Map();
  for (const x of pedidos) {
    const fecha = new Date(x?.fecha);
    if (!esId(x?.partido) || !x.fecha || Number.isNaN(+fecha)) throw falla(400, 'Hay un partido sin hora');
    if (porId.has(x.partido)) throw falla(400, 'Hay un partido repetido');
    const lugar = jornada.programa.lugares[x.lugar ?? 0];
    if (!lugar) throw falla(400, 'Hay un partido en una sede que no es de esta jornada');
    porId.set(x.partido, { fecha: conHora(fecha), cancha: String(x.cancha ?? '').trim() || null, lugar });
  }
  const docs = await Partido.find({ $or: [{ _id: { $in: [...porId.keys()] } }, { actividad: jornadaId }] });
  if (docs.filter((p) => porId.has(id(p))).length !== porId.size) throw falla(409, 'Alguno de los partidos ya no existe. Recargá la jornada.');

  const nombre = (p) => p.nombrePartido || 'un partido por definir';
  const cambios = [];
  for (const p of docs) {
    const pedido = porId.get(id(p));
    const estaba = id(p.actividad) === id(jornada);
    const igual = estaba && pedido && +pedido.fecha === +p.fecha && pedido.cancha === (p.cancha ?? null) && claveLugar(pedido.lugar) === claveLugar(p) && p.fechaConfirmada !== false;
    if (igual) continue;
    if (!alcance.esPropio(p)) {
      if (!pedido) continue; // de una competencia que no maneja: queda como está
      throw falla(403, `No manejás la competencia de ${nombre(p)}`);
    }
    if (!SE_PUEDE_MOVER.includes(p.estado)) {
      if (!pedido) continue; // ya se jugó: es parte de la jornada
      throw falla(409, `${nombre(p)} ya empezó o se jugó: no se puede cambiar`);
    }
    if (pedido) {
      const desde = +pedido.fecha - +jornada.fechaInicio;
      if (desde < -12 * HORA || desde > 24 * HORA) throw falla(400, `${nombre(p)} quedó fuera del día de la jornada`);
      const { canchas, ubicacion } = pedido.lugar;
      if (pedido.cancha && canchas.length && !canchas.includes(pedido.cancha)) throw falla(400, `La cancha "${pedido.cancha}" no se usa en ${ubicacion || 'esta jornada'}`);
    }
    cambios.push([p, pedido]);
  }

  // Dos personas armando la misma jornada: la segunda se entera en vez de pisar a la primera.
  const turno = await Actividad.updateOne({ _id: jornadaId, 'programa.revision': revision }, { $inc: { 'programa.revision': 1 } });
  if (!turno.modifiedCount) throw falla(409, 'Alguien más cambió esta jornada mientras la editabas. Recargala para ver cómo quedó.');

  for (const [p, pedido] of cambios) {
    if (pedido) {
      const { sede, ubicacion } = pedido.lugar;
      p.set({ sede, ubicacion, cancha: pedido.cancha, fecha: pedido.fecha, fechaConfirmada: true, actividad: jornada._id, estado: 'programado' });
      if (/a confirmar/i.test(p.jornada ?? '')) p.jornada = p.jornada.replace(/\s*\(?\s*fecha a confirmar\s*\)?/i, '').trim() || null;
    } else {
      p.set({ actividad: null, fechaConfirmada: false, sede: null, cancha: null, ubicacion: '' });
    }
    await guardarPartido(p);
  }
  await ajustarFin(jornadaId);
}

/**
 * No se juega (llueve, no hay cancha): suspende lo que falta y avisa en el momento a quienes ya lo
 * tenían agendado. `reanudar` lo deshace. Lo que ya empezó o se jugó no cambia.
 */
export async function suspender({ jornadaId, reanudar = false, user }) {
  const { alcance } = await traer(jornadaId, user);
  const [de, a] = reanudar ? ['suspendido', 'programado'] : ['programado', 'suspendido'];
  const partidos = (await Partido.find({ actividad: jornadaId, estado: de })).filter(alcance.esPropio);
  if (!partidos.length) throw falla(409, reanudar ? 'No hay partidos suspendidos en esta jornada' : 'No queda ningún partido por suspender');
  // Si alguien la está editando, que se entere al guardar.
  await Actividad.updateOne({ _id: jornadaId }, { $inc: { 'programa.revision': 1 } });
  for (const p of partidos) {
    p.estado = a;
    await guardarPartido(p);
  }
  const avisados = reanudar ? { equipos: 0, arbitros: 0 } : await avisar({ jornadaId, user });
  return { partidos: partidos.length, ...avisados };
}

export async function eliminar({ jornadaId, user }) {
  const { jornada, alcance } = await traer(jornadaId, user);
  const partidos = await Partido.find({ actividad: jornadaId }).select('estado competencia temporada').lean();
  if (partidos.some((p) => !SE_PUEDE_MOVER.includes(p.estado))) throw falla(409, 'Ya tiene partidos jugados, así que no se puede eliminar');
  if (partidos.some((p) => !alcance.esPropio(p))) throw falla(403, 'Tiene partidos de una competencia que no manejás');
  await guardarPrograma({ jornadaId, partidos: [], revision: jornada.programa.revision, user });
  if (jornada.programa.avisado.length) await avisar({ jornadaId, user });
  await Actividad.deleteOne({ _id: jornadaId });
}

/**
 * Deja a esta persona en este puesto en estos partidos de la jornada, y en ningún otro. No la pone
 * donde se pisa, ni saca a quien ya ocupa el lugar.
 */
export async function asignarPersona({ jornadaId, usuarioId, rol, partidos: elegidos, user }) {
  const { jornada, alcance } = await traer(jornadaId, user);
  const maximo = CUERPO_ARBITRAL[rol];
  if (!maximo || !usuarioId || typeof usuarioId !== 'string') throw falla(400, 'Elegí a la persona y qué puesto ocupa');
  if (!Array.isArray(elegidos) || !elegidos.every(esId)) throw falla(400, 'Elegí los partidos');
  const partidos = await Partido.find({ actividad: jornadaId, estado: 'programado' }).select('nombrePartido fecha fechaConfirmada estado competencia temporada').lean();
  const quiere = new Set(elegidos);
  const nombre = (p) => p.nombrePartido || 'un partido por definir';
  if (elegidos.some((x) => !partidos.some((p) => id(p) === x && alcance.esPropio(p)))) throw falla(409, 'Alguno de los partidos ya no está en esta jornada o no lo manejás. Recargala.');

  const [enJornada, designadas] = await Promise.all([
    AsignacionPartido.find({ partido: { $in: partidos.map((p) => p._id) }, estado: 'activa', rol: { $in: ROLES } }).lean(),
    DesignacionArbitral.find({ partido: { $in: elegidos } }).lean(),
  ]);
  const suyas = enJornada.filter((a) => a.usuarioId === usuarioId);
  const organizacionId = id(jornada.organizacion);
  if (!suyas.length && !(await esAdminDeOrganizacion({ organizacionId, usuarioId })) && !(await MiembroOrganizacion.exists({ organizacion: organizacionId, usuarioId, estado: 'activo' }))) {
    throw falla(403, 'Esa persona no está en el staff de la organización');
  }
  const deEstePuesto = suyas.filter((a) => a.rol === rol && !a.equipo && partidos.some((p) => id(p) === id(a.partido) && alcance.esPropio(p)));
  const nuevos = partidos.filter((p) => quiere.has(id(p)) && !deEstePuesto.some((a) => id(a.partido) === id(p)));
  const sobran = deEstePuesto.filter((a) => !quiere.has(id(a.partido)));
  for (const p of nuevos) {
    const enEste = enJornada.filter((a) => id(a.partido) === id(p));
    if (enEste.some((a) => a.usuarioId === usuarioId && (a.rol === rol || (ROLES_ARBITRO.includes(a.rol) && ROLES_ARBITRO.includes(rol))))) throw falla(409, `Ya tiene otro puesto en ${nombre(p)}`);
    const deEquipos = designadas.filter((d) => id(d.partido) === id(p)).flatMap((d) => d.puestos).filter((x) => x.rol === rol).reduce((n, x) => n + x.cantidad, 0);
    if (enEste.filter((a) => a.rol === rol && !a.equipo).length + deEquipos >= maximo) throw falla(409, `En ${nombre(p)} ese puesto ya está cubierto`);
  }
  const impedimento = elegidos.length ? await impedimentoDeJornada({ partidos: elegidos, personas: [usuarioId], sinContar: sobran.map((a) => a._id) }) : null;
  if (impedimento) throw falla(409, impedimento);

  if (nuevos.length) await AsignacionPartido.create(nuevos.map((p) => ({ usuarioId, rol, partido: p._id, creadoPor: user.uid, ...ventanaDeAcceso(p.fecha) })), { ordered: true });
  if (sobran.length) await AsignacionPartido.deleteMany({ _id: { $in: sobran.map((a) => a._id) } });
  if (nuevos.length === 1) avisarAsignados({ partido: nuevos[0], nuevos: [{ rol, usuarioId }], uid: user.uid });
  else if (nuevos.length) {
    avisarSinBloquear(async () => crearAviso([usuarioId], {
      tipo: 'arbitraje-asignado',
      ...textoArbitrajeJornada({ fecha: jornada.fechaInicio, partidos: await Partido.find({ _id: { $in: nuevos.map((p) => p._id) } }).select(CAMPOS).populate(POBLAR).sort({ fecha: 1 }).lean(), sacados: [] }),
      link: '/arbitros', app: 'manager', entidad: 'actividad', entidadId: jornadaId, excluir: [user.uid],
    }));
  }
}

/** Sortea qué equipos arbitran, en las fases de la jornada que tienen la regla. Sólo estos partidos. */
export async function sortearArbitros({ jornadaId, rehacer, user }) {
  const { alcance } = await traer(jornadaId, user);
  const partidos = (await Partido.find({ actividad: jornadaId, estado: 'programado', fase: { $ne: null } }).select('fase competencia temporada').lean()).filter(alcance.esPropio);
  const fases = await Fase.find({ _id: { $in: partidos.map((p) => p.fase) }, 'configuracion.arbitraje.equipos.0': { $exists: true } }).select('_id').lean();
  if (!fases.length) throw falla(400, 'Ninguna de estas ligas tiene definido qué puestos pone cada equipo. Se configura en el reglamento de la fase.');
  const total = { cubiertos: 0, sinCubrir: 0, sinCambios: 0, porDefinir: 0 };
  for (const f of fases) {
    const r = await sortearFase({ faseId: id(f), uid: user.uid, rehacer, partidos: partidos.filter((p) => id(p.fase) === id(f)).map((p) => p._id) });
    for (const k of Object.keys(total)) total[k] += r[k];
  }
  const conRegla = new Set(fases.map(id));
  return { ...total, sinRegla: partidos.filter((p) => !conRegla.has(id(p.fase))).length };
}

// --- Avisar ---

/** Qué cambió desde la última vez que se avisó. */
async function cambiosSinAvisar(jornada) {
  if (+jornada.fechaFin < Date.now()) return { cantidad: 0, hoy: [], nuevos: [], sacados: [] };
  const hoy = await Partido.find({ actividad: jornada._id, estado: 'programado' }).select(CAMPOS).populate(POBLAR).sort({ fecha: 1 }).lean();
  const antes = new Map((jornada.programa.avisado ?? []).map((a) => [id(a.partido), a]));
  const nuevos = hoy.filter((p) => {
    const a = antes.get(id(p));
    return !a || +a.fecha !== +p.fecha || (a.cancha ?? null) !== (p.cancha ?? null) || a.lugar !== (p.ubicacion ?? '');
  });
  const faltan = [...antes.keys()].filter((x) => !hoy.some((p) => id(p) === x));
  // Los que se suspendieron o quedaron sin fecha. Los que pasaron a otra jornada se avisan desde ahí.
  const sacados = faltan.length ? await Partido.find({ _id: { $in: faltan }, $or: [{ estado: 'programado', fechaConfirmada: false }, { estado: { $in: ['suspendido', 'cancelado'] } }] }).select(CAMPOS).populate(POBLAR).lean() : [];
  return { cantidad: nuevos.length + sacados.length, hoy, nuevos, sacados };
}

/** Un solo aviso por equipo y por árbitro, con todo lo que le toca ese día. Sólo a quienes les cambió algo. */
export async function avisar({ jornadaId, user }) {
  const { jornada } = await traer(jornadaId, user);
  const { cantidad, hoy, nuevos, sacados } = await cambiosSinAvisar(jornada);
  if (!cantidad) return { equipos: 0, arbitros: 0 };
  const tocados = [...nuevos, ...sacados];
  const idsTocados = tocados.map((p) => p._id);
  const [asignadas, designadas] = await Promise.all([
    AsignacionPartido.find({ partido: { $in: [...hoy, ...sacados].map((p) => p._id) }, estado: 'activa', rol: { $in: ROLES } }).select('usuarioId partido rol').lean(),
    DesignacionArbitral.find({ partido: { $in: [...hoy, ...sacados].map((p) => p._id) } }).select('equipo partido').lean(),
  ]);
  const toca = (x) => idsTocados.some((t) => id(t) === id(x.partido));
  const juega = (p, e) => [p.equipoLocal, p.equipoVisitante].some((x) => x && id(x) === e);
  const de = (lista, clave, quien) => (p) => lista.some((x) => id(x.partido) === id(p) && id(x[clave]) === quien);

  const equipos = new Set([...tocados.flatMap((p) => [p.equipoLocal, p.equipoVisitante]).filter(Boolean).map(id), ...designadas.filter(toca).map((d) => id(d.equipo))]);
  const arbitros = new Set(asignadas.filter(toca).map((a) => id(a.usuarioId)));
  const base = { entidad: 'actividad', entidadId: jornadaId, excluir: [user.uid] };
  avisarSinBloquear(async () => {
    for (const e of equipos) {
      const arbitra = de(designadas, 'equipo', e);
      const texto = textoJornadaEquipo({ fecha: jornada.fechaInicio, equipo: e, juega: hoy.filter((p) => juega(p, e)), arbitra: hoy.filter(arbitra), sacados: sacados.filter((p) => juega(p, e) || arbitra(p)) });
      await crearAviso(await adminsDelEquipo(e, 'lineup.manage'), { ...base, tipo: 'jornada-programada', ...texto, link: hoy.some((p) => juega(p, e)) || !hoy.some(arbitra) ? '/partidos' : '/competencias?ver=arbitraje', app: 'dt' });
    }
    for (const u of arbitros) {
      const suyo = de(asignadas, 'usuarioId', u);
      await crearAviso([u], { ...base, tipo: 'jornada-programada', ...textoArbitrajeJornada({ fecha: jornada.fechaInicio, partidos: hoy.filter(suyo), sacados: sacados.filter(suyo) }), link: '/arbitros', app: 'manager' });
    }
  });
  await Actividad.updateOne({ _id: jornadaId }, { $set: {
    'programa.avisado': hoy.map((p) => ({ partido: p._id, fecha: p.fecha, cancha: p.cancha ?? null, lugar: p.ubicacion ?? '' })), 'programa.avisadaEn': new Date(),
  } });
  return { equipos: equipos.size, arbitros: arbitros.size };
}
