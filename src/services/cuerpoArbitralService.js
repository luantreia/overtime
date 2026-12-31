// services/cuerpoArbitralService.js
//
// El cuerpo arbitral de un partido: quién ocupa cada puesto. Son asignaciones comunes
// (AsignacionPartido), así que además le abren el partido a esa persona en Overtime Partido.
import AsignacionPartido from '../models/Partido/AsignacionPartido.js';
import DesignacionArbitral from '../models/Partido/DesignacionArbitral.js';
import Partido from '../models/Partido/Partido.js';
import Actividad from '../models/Actividad/Actividad.js';
import Usuario from '../models/Usuario.js';
import Jugador from '../models/Jugador/Jugador.js';
import { CUERPO_ARBITRAL, NOMBRE_ROL_PARTIDO, ROLES_ARBITRO } from '../constants/matchPermissions.js';
import { margenEntrePartidos } from './margenJornadaService.js';
import { adminsDelEquipo, avisarSinBloquear, crear } from './notificacionService.js';
import { enOtraSede, mismaJornada } from '../utils/lugarPartido.js';
import { esSoloDia, textoAsignado, textoAsignacionCambiada, textoSuspendido } from '../utils/avisosPuros.js';

const HORA = 3600000;
// Hasta dónde se buscan otros partidos: cubre la jornada con los partidos más largos.
const VENTANA = 4 * HORA;

/** El acceso dura hasta el fin de ese día en Argentina, o 6 horas si el partido es a la noche. */
export function ventanaDeAcceso(fecha, ahora = new Date()) {
  const f = new Date(fecha);
  const dia = f.toLocaleDateString('en-CA', { timeZone: esSoloDia(f) ? 'UTC' : 'America/Argentina/Buenos_Aires' });
  const hasta = new Date(Math.max(new Date(`${dia}T23:59:59.999-03:00`).getTime(), f.getTime() + 6 * HORA));
  return { desde: new Date(Math.min(ahora.getTime(), new Date(`${dia}T00:00:00-03:00`).getTime())), hasta };
}

/** Error de carga legible, o null. */
export function errorDeCuerpo(puestos) {
  if (!Array.isArray(puestos) || puestos.length > 12) return 'El cuerpo arbitral no es válido';
  const cuantos = {};
  const vistos = new Set();
  const arbitros = new Set();
  for (const { rol, usuarioId } of puestos) {
    const maximo = CUERPO_ARBITRAL[rol];
    if (!maximo || !usuarioId) return 'Hay un puesto sin persona o que no existe';
    cuantos[rol] = (cuantos[rol] ?? 0) + 1;
    if (cuantos[rol] > maximo) return `Sólo puede haber ${maximo} en el puesto ${NOMBRE_ROL_PARTIDO[rol]}`;
    const clave = `${rol}:${usuarioId}`;
    if (vistos.has(clave) || (ROLES_ARBITRO.includes(rol) && arbitros.has(String(usuarioId)))) {
      return 'Una persona no puede ocupar dos puestos de árbitro en el mismo partido';
    }
    vistos.add(clave);
    if (ROLES_ARBITRO.includes(rol)) arbitros.add(String(usuarioId));
  }
  return null;
}

/**
 * Deja el cuerpo arbitral de estos partidos tal como viene en `puestos`. Sólo toca lo que cambia, y
 * no toca otros roles (transmisión, veedor) ni a quienes puso un equipo designado. Avisa a quien se suma.
 */
export async function guardarCuerpo({ partidos, puestos, uid }) {
  const roles = Object.keys(CUERPO_ARBITRAL);
  for (const partido of partidos) {
    const actuales = await AsignacionPartido.find({ partido: partido._id, rol: { $in: roles }, estado: 'activa', equipo: null });
    const clave = (a) => `${a.rol}:${a.usuarioId}`;
    const pedidos = new Map(puestos.map((p) => [clave(p), p]));
    const sobran = actuales.filter((a) => !pedidos.has(clave(a)));
    const estaban = new Set(actuales.map(clave));
    const nuevos = puestos.filter((p) => !estaban.has(clave(p)));

    if (nuevos.length) {
      await AsignacionPartido.create(nuevos.map(({ rol, usuarioId }) => ({
        usuarioId: String(usuarioId), rol, partido: partido._id, creadoPor: uid, ...ventanaDeAcceso(partido.fecha),
      })), { ordered: true });
    }
    if (sobran.length) await AsignacionPartido.deleteMany({ _id: { $in: sobran.map((a) => a._id) } });

    avisarAsignados({ partido, nuevos, uid });
  }
}

export function avisarAsignados({ partido, nuevos, uid }) {
  if (partido.estado !== 'programado') return;
  for (const { rol, usuarioId } of nuevos) {
    avisarSinBloquear(() => crear([usuarioId], {
      tipo: 'arbitraje-asignado',
      ...textoAsignado(NOMBRE_ROL_PARTIDO[rol], partido.nombrePartido, partido.fechaConfirmada === false ? null : partido.fecha),
      link: '/arbitros',
      app: 'manager',
      entidad: 'partido',
      entidadId: partido._id,
      excluir: [uid],
    }));
  }
}

/** Personas que ya tienen otro partido a la misma hora, o en otra sede de la jornada. Informa, no impide: puede ser un error de horario. */
export async function choquesDeHorario(partidos) {
  const ids = partidos.map((p) => p._id);
  const propias = await AsignacionPartido.find({ partido: { $in: ids }, estado: 'activa', rol: { $in: Object.keys(CUERPO_ARBITRAL) } }).lean();
  const conFecha = partidos.filter((p) => p.fechaConfirmada !== false && !esSoloDia(p.fecha));
  if (!propias.length || !conFecha.length) return [];

  const tiempos = conFecha.map((p) => new Date(p.fecha).getTime());
  const cercanos = await Partido.find({
    $or: [
      { fecha: { $gt: new Date(Math.min(...tiempos) - VENTANA), $lt: new Date(Math.max(...tiempos) + VENTANA) } },
      { actividad: { $in: conFecha.map((p) => p.actividad).filter(Boolean) } },
    ],
    fechaConfirmada: { $ne: false },
    estado: { $in: ['programado', 'en_juego'] },
  }).select('nombrePartido fecha actividad sede ubicacion').lean();
  const [alcanza, sePisan] = await Promise.all([margenEntrePartidos(conFecha), margenEntrePartidos(conFecha, { viaje: false })]);
  const partidoDe = new Map(cercanos.map((p) => [String(p._id), p]));
  const todas = await AsignacionPartido.find({
    partido: { $in: cercanos.map((p) => p._id) }, estado: 'activa', usuarioId: { $in: propias.map((a) => a.usuarioId) },
  }).lean();

  const choques = new Map();
  for (const a of propias) {
    const mio = conFecha.find((p) => String(p._id) === String(a.partido));
    if (!mio) continue;
    for (const b of todas) {
      if (b.usuarioId !== a.usuarioId || String(b.partido) === String(a.partido)) continue;
      const otro = partidoDe.get(String(b.partido));
      if (esSoloDia(otro.fecha)) continue;
      const falta = Math.abs(new Date(otro.fecha) - new Date(mio.fecha));
      let texto;
      if (falta < sePisan(mio, otro)) texto = 'tiene dos partidos que se pisan';
      else if (falta < alcanza(mio, otro)) texto = 'tiene menos de una hora para llegar de una sede a la otra';
      else if (mismaJornada(mio, otro) && enOtraSede(mio, otro)) texto = 'tiene que viajar de una sede a la otra';
      else continue;
      choques.set([String(a.partido), String(b.partido)].sort().join() + a.usuarioId, { usuarioId: a.usuarioId, texto, partidos: [mio.nombrePartido, otro.nombrePartido] });
    }
  }
  if (!choques.size) return [];
  const usuarios = await Usuario.find({ _id: { $in: [...choques.values()].map((c) => c.usuarioId) } }).select('nombre').lean();
  const nombre = new Map(usuarios.map((u) => [String(u._id), u.nombre]));
  return [...choques.values()].map((c) => `${nombre.get(c.usuarioId) ?? 'Alguien'} ${c.texto}: ${c.partidos.map((n) => n || 'un partido sin equipos').join(' y ')}.`);
}

/** Cambió la fecha del partido: el acceso se corre con él y se avisa a quienes trabajan. */
export async function sincronizarAsignaciones(partidoId, { avisar = true } = {}) {
  const partido = await Partido.findById(partidoId).select('fecha fechaConfirmada estado nombrePartido').lean();
  if (!partido) return;
  const asignaciones = await AsignacionPartido.find({ partido: partidoId, estado: 'activa', hasta: { $ne: null } }).lean();
  await AsignacionPartido.updateMany({ _id: { $in: asignaciones.map((a) => a._id) } }, { $set: ventanaDeAcceso(partido.fecha) });
  if (!avisar || partido.estado !== 'programado' || partido.fechaConfirmada === false) return;
  await crear(asignaciones.map((a) => a.usuarioId), {
    tipo: 'arbitraje-cambiado',
    ...textoAsignacionCambiada(partido.nombrePartido, partido.fecha),
    link: '/arbitros',
    app: 'manager',
    entidad: 'partido',
    entidadId: partidoId,
  });
  for (const equipo of await DesignacionArbitral.find({ partido: partidoId }).distinct('equipo')) {
    await crear(await adminsDelEquipo(equipo, 'lineup.manage'), {
      tipo: 'arbitraje-equipo',
      ...textoAsignacionCambiada(partido.nombrePartido, partido.fecha),
      titulo: 'Cambió un partido que arbitra tu equipo',
      link: '/competencias?ver=arbitraje',
      app: 'dt',
      entidad: 'partido',
      entidadId: partidoId,
    });
  }
}

/** Se suspendió o canceló: se enteran los dos equipos y quienes lo arbitran. En una jornada va junto con lo demás, al tocar «Avisar». */
export async function avisarSuspension(partidoId) {
  const partido = await Partido.findById(partidoId).select('fecha fechaConfirmada estado nombrePartido actividad equipoLocal equipoVisitante').lean();
  if (!partido || !['suspendido', 'cancelado'].includes(partido.estado) || partido.fechaConfirmada === false || new Date(partido.fecha) < Date.now() - 24 * HORA) return;
  if (partido.actividad && await Actividad.exists({ _id: partido.actividad, tipo: 'jornada' })) return;
  const base = { ...textoSuspendido(partido), entidad: 'partido', entidadId: partidoId };
  const asignados = await AsignacionPartido.find({ partido: partidoId, estado: 'activa' }).distinct('usuarioId');
  await crear(asignados, { ...base, tipo: 'arbitraje-cambiado', link: '/arbitros', app: 'manager' });
  const designados = await DesignacionArbitral.find({ partido: partidoId }).distinct('equipo');
  for (const equipo of new Set([partido.equipoLocal, partido.equipoVisitante, ...designados].filter(Boolean).map(String))) {
    await crear(await adminsDelEquipo(equipo, 'lineup.manage'), { ...base, tipo: 'jornada-programada', link: '/partidos', app: 'dt' });
  }
}

/** Para la ficha pública: puesto, nombre y, si reclamó su ficha de jugador, cuál es. Nada de la cuenta. */
export async function cuerpoPublico(partidoId) {
  const roles = Object.keys(CUERPO_ARBITRAL);
  const lista = await AsignacionPartido.find({ partido: partidoId, estado: 'activa', rol: { $in: roles } })
    .populate('usuarioId', 'nombre').lean();
  const fichas = await Jugador.find({ userId: { $in: lista.map((a) => a.usuarioId?._id).filter(Boolean) } }).select('userId').lean();
  const fichaDe = new Map(fichas.map((j) => [String(j.userId), String(j._id)]));
  return lista
    .filter((a) => a.usuarioId?.nombre)
    .sort((a, b) => roles.indexOf(a.rol) - roles.indexOf(b.rol))
    .map((a) => ({ rol: a.rol, puesto: NOMBRE_ROL_PARTIDO[a.rol], nombre: a.usuarioId.nombre, jugador: fichaDe.get(String(a.usuarioId._id)) ?? null }));
}

/**
 * Los partidos terminados en los que esta persona dirigió o estuvo en la mesa, para su ficha pública.
 * `dirigidos` cuenta sólo los puestos de árbitro. Las asignaciones a una fase entera no suman: no
 * dicen en qué partidos estuvo.
 */
export async function arbitrajeDeJugador(userId) {
  const vacio = { dirigidos: 0, puestos: [], partidos: [] };
  if (!userId) return vacio;
  const roles = Object.keys(CUERPO_ARBITRAL);
  const asignaciones = await AsignacionPartido.find({ usuarioId: String(userId), partido: { $ne: null }, estado: 'activa', rol: { $in: roles } })
    .select('partido rol').lean();
  if (!asignaciones.length) return vacio;

  const partidos = await Partido.find({ _id: { $in: asignaciones.map((a) => a.partido) }, estado: 'finalizado' })
    .select('fecha fechaConfirmada estado marcadorLocal marcadorVisitante modalidad categoria equipoLocal equipoVisitante competencia')
    .populate('equipoLocal', 'nombre escudo')
    .populate('equipoVisitante', 'nombre escudo')
    .populate('competencia', 'nombre')
    .sort({ fecha: -1, _id: -1 })
    .lean();

  const rolesDe = new Map(partidos.map((p) => [String(p._id), new Set()]));
  for (const a of asignaciones) rolesDe.get(String(a.partido))?.add(a.rol);
  const conjuntos = [...rolesDe.values()];
  return {
    dirigidos: conjuntos.filter((s) => ROLES_ARBITRO.some((r) => s.has(r))).length,
    puestos: roles
      .map((rol) => ({ rol, puesto: NOMBRE_ROL_PARTIDO[rol], cantidad: conjuntos.filter((s) => s.has(rol)).length }))
      .filter((p) => p.cantidad),
    partidos: partidos.map(({ _id, ...p }) => ({
      partido: { id: _id, ...p },
      puestos: roles.filter((r) => rolesDe.get(String(_id)).has(r)).map((r) => NOMBRE_ROL_PARTIDO[r]),
    })),
  };
}
