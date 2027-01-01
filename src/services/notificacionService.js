// services/notificacionService.js
//
// Crea avisos y los emite en tiempo real. NUNCA lanza: si la base o el socket fallan, se loguea y
// la operación que lo llamó sigue igual. Quien llama lo dispara sin await (fire-and-forget).

import mongoose from 'mongoose';
import Notificacion from '../models/Notificacion.js';
import Jugador from '../models/Jugador/Jugador.js';
import Equipo from '../models/Equipo/Equipo.js';
import MiembroEquipo from '../models/Equipo/MiembroEquipo.js';
import Organizacion from '../models/Organizacion.js';
import MiembroOrganizacion from '../models/Organizacion/MiembroOrganizacion.js';
import { orgPermissionImplies, mergeOrgPermissions } from '../constants/orgPermissions.js';
import { rolesDe } from '../utils/rolesDeMiembro.js';
import logger from '../utils/logger.js';
import { getIo, roomUsuario } from './socketRegistry.js';
import { destinatariosUnicos, adminsDeEquipo } from '../utils/avisosPuros.js';

export const EVENTO_NOTIFICACION = 'notificacion:nueva';

/**
 * Guarda una notificación por destinatario y la emite a su room.
 *
 * @param {string[]} destinatarios uids. Se deduplican y se ignoran vacíos.
 * @param {{tipo: string, titulo: string, mensaje?: string, link?: string, app?: 'manager'|'dt'|'organizaciones',
 *          entidad?: string, entidadId?: string, excluir?: string[]}} payload
 * @returns {Promise<Array>} las notificaciones creadas (vacío si falló o no había destinatarios)
 */
export async function crear(destinatarios, payload) {
  try {
    const uids = destinatariosUnicos(destinatarios, payload?.excluir);
    if (uids.length === 0) return [];

    const base = {
      tipo: payload.tipo,
      titulo: payload.titulo,
      mensaje: payload.mensaje ?? '',
      link: payload.link ?? '',
      app: payload.app ?? 'manager',
      entidad: payload.entidad ?? null,
      entidadId: payload.entidadId ? String(payload.entidadId) : null,
    };

    const creadas = await Notificacion.insertMany(
      uids.map((usuario) => ({ ...base, usuario })),
      { ordered: false }
    );

    const io = getIo();
    if (io) {
      for (const n of creadas) {
        io.to(roomUsuario(n.usuario)).emit(EVENTO_NOTIFICACION, aPayloadSocket(n));
      }
    }
    return creadas;
  } catch (error) {
    logger.error('No se pudo crear la notificación', { tipo: payload?.tipo, error: error.message });
    return [];
  }
}

/**
 * Corre un aviso en segundo plano: el flujo que lo dispara responde sin esperarlo, y si el aviso
 * falla (consulta de destinatarios incluida) sólo se loguea.
 */
export function avisarSinBloquear(tarea) {
  Promise.resolve()
    .then(tarea)
    .catch((error) => logger.error('Falló un aviso en segundo plano', { error: error?.message }));
}

/** Forma que ve el frontend, tanto en el socket como en GET /api/notificaciones. */
export function aPayloadSocket(n) {
  const o = typeof n.toObject === 'function' ? n.toObject() : n;
  return {
    _id: String(o._id),
    tipo: o.tipo,
    titulo: o.titulo,
    mensaje: o.mensaje ?? '',
    link: o.link ?? '',
    app: o.app ?? 'manager',
    entidad: o.entidad ?? null,
    entidadId: o.entidadId ?? null,
    leida: !!o.leida,
    createdAt: o.createdAt,
  };
}

/** uids de las cuentas de estas fichas. Las fichas sin dueño (sin userId) se saltean. */
export async function usuariosDeJugadores(jugadorIds = []) {
  if (!jugadorIds.length) return [];
  const jugadores = await Jugador.find({ _id: { $in: jugadorIds }, userId: { $ne: null } })
    .select('userId')
    .lean();
  return destinatariosUnicos(jugadores.map((j) => j.userId));
}

/**
 * Un equipo contestó la invitación de una organización a jugar. Null si no era una invitación, sino
 * un pedido del propio equipo.
 */
export async function avisoDeInvitacion({ tipo, estado, creadoPor, datosPropuestos }) {
  if (tipo !== 'participacion-temporada-crear') return null;
  const { equipoId, temporadaId, faseId } = datosPropuestos ?? {};
  if (!equipoId || (await adminsDelEquipo(equipoId, 'team.*')).includes(String(creadoPor))) return null;
  const [equipo, temporada] = await Promise.all([
    Equipo.findById(equipoId).select('nombre').lean(),
    mongoose.model('Temporada').findById(temporadaId).select('nombre competencia').populate('competencia', 'nombre').lean(),
  ]);
  if (!equipo || !temporada?.competencia) return null;
  const acepto = estado === 'aceptado';
  const pt = acepto && faseId ? await mongoose.model('ParticipacionTemporada').findOne({ equipo: equipoId, temporada: temporadaId }).select('_id').lean() : null;
  const espera = !!pt && !(await mongoose.model('ParticipacionFase').exists({ participacionTemporada: pt._id }));
  return {
    titulo: `${equipo.nombre} ${acepto ? 'aceptó jugar' : 'no va a jugar'} ${temporada.competencia.nombre}`.slice(0, 160),
    mensaje: acepto ? `Ya está en la temporada ${temporada.nombre}.${espera ? ' Como el torneo ya empezó, entra en el siguiente.' : ''}` : `Rechazó la invitación a la temporada ${temporada.nombre}.`,
    link: `/competencias/${temporada.competencia._id}`,
    app: 'organizaciones',
  };
}

/** uids que gestionan el equipo: creador, admins y miembros con `permiso`. */
export async function adminsDelEquipo(equipoId, permiso = 'trainings.manage') {
  const equipo = await Equipo.findById(equipoId).select('creadoPor administradores').lean();
  if (!equipo) return [];
  const miembros = await MiembroEquipo.find({ equipo: equipoId, estado: 'activo' })
    .select('usuarioId rol permisos estado')
    .lean();
  return adminsDeEquipo(equipo, miembros, permiso);
}

/** uids que administran la organización: creador, admins y miembros con control total. */
export async function adminsDeLaOrganizacion(organizacionId) {
  const org = await Organizacion.findById(organizacionId).select('creadoPor administradores').lean();
  if (!org) return [];
  const miembros = await MiembroOrganizacion.find({ organizacion: organizacionId, estado: 'activo' })
    .select('usuarioId rol roles permisos')
    .lean();
  const conControl = miembros.filter((m) => orgPermissionImplies(mergeOrgPermissions(rolesDe(m), m.permisos ?? []), 'org.*'));
  return destinatariosUnicos([org.creadoPor, ...(org.administradores ?? []), ...conControl.map((m) => m.usuarioId)]);
}
