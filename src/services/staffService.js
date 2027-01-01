// services/staffService.js
//
// El staff de equipos y organizaciones. Regla: sólo el admin (creador o administradores) suma y
// saca gente. Una persona puede tener varios roles a la vez.
//
// Las competencias de un organizador se guardan en `Competencia.administradores` y no en el
// miembro: así vale todo lo que ya miraba esa lista (editar, aprobar solicitudes, avisos) y no hay
// dos lugares que puedan decir cosas distintas.
import mongoose from 'mongoose';
import Equipo from '../models/Equipo/Equipo.js';
import MiembroEquipo from '../models/Equipo/MiembroEquipo.js';
import Organizacion from '../models/Organizacion.js';
import MiembroOrganizacion from '../models/Organizacion/MiembroOrganizacion.js';
import Competencia from '../models/Competencia/Competencia.js';
import Usuario from '../models/Usuario.js';
import { TEAM_STAFF_ROLES } from '../constants/teamPermissions.js';
import { ORG_STAFF_ROLES } from '../constants/orgPermissions.js';
import { rolesDe } from '../utils/rolesDeMiembro.js';
import { gestionDelEquipo, hasTeamPermission } from './teamPermissionService.js';
import { apagarPorAdminPropio } from './gestionEquiposService.js';
import { esAdminDeOrganizacion, hasOrgPermission } from './orgPermissionService.js';

const { Types } = mongoose;

export const TIPOS_STAFF = {
  equipo: { Entidad: Equipo, Miembro: MiembroEquipo, roles: TEAM_STAFF_ROLES },
  organizacion: { Entidad: Organizacion, Miembro: MiembroOrganizacion, roles: ORG_STAFF_ROLES },
};

export const esAdminDeStaff = (tipo, entidadId, { uid, rol }) => (tipo === 'equipo'
  ? hasTeamPermission({ equipoId: String(entidadId), usuarioId: uid, rolGlobal: rol, permission: 'team.*' })
  : esAdminDeOrganizacion({ organizacionId: String(entidadId), usuarioId: uid, rolGlobal: rol }));

/**
 * La organización que recibió de Overtime un equipo sin dueño puede invitar a su primer admin, y nada
 * más. Si el equipo ya tenía admin y sólo le prestó la gestión, no: sería quedarse con el equipo.
 */
export async function puedeBuscarleAdmin(tipo, entidadId, { uid }) {
  if (tipo !== 'equipo') return false;
  const g = await gestionDelEquipo(entidadId);
  return g?.gestion.origen === 'overtime' && hasOrgPermission({ organizacionId: String(g.organizacion), usuarioId: uid, permission: 'teams.manage' });
}

/** Una lista con los ids válidos, sin repetir. */
export const idsValidos = (lista) => [...new Set((Array.isArray(lista) ? lista : []).map(String).filter((id) => Types.ObjectId.isValid(id)))];

/** Deja a la persona organizando exactamente estas competencias de la organización. */
export async function fijarCompetenciasDe({ organizacionId, usuarioId, competencias = [], session = null }) {
  const ids = idsValidos(competencias);
  const opciones = session ? { session } : {};
  await Competencia.updateMany(
    { organizacion: organizacionId, administradores: usuarioId, _id: { $nin: ids } },
    { $pull: { administradores: usuarioId } },
    opciones,
  );
  if (ids.length) {
    await Competencia.updateMany(
      { organizacion: organizacionId, _id: { $in: ids } },
      { $addToSet: { administradores: usuarioId } },
      opciones,
    );
  }
}

/** Los miembros con sus roles completos y las competencias que organiza cada uno. */
export async function conRolesYCompetencias(organizacionId, miembros) {
  const competencias = await Competencia.find({ organizacion: organizacionId }).select('nombre administradores').lean();
  return miembros.map((doc) => {
    const m = doc.toObject ? doc.toObject() : doc;
    const uid = String(m.usuarioId?._id || m.usuarioId);
    const suyas = competencias.filter((c) => (c.administradores || []).some((a) => String(a) === uid));
    const roles = rolesDe(m);
    // Puede llevar una competencia desde antes de que existiera el rol: mostrarlo como lo que es.
    if (suyas.length && !roles.includes('organizador')) roles.push('organizador');
    return { ...m, roles, competencias: suyas.map((c) => ({ _id: c._id, nombre: c.nombre })) };
  });
}

/**
 * Suma roles a una persona (la agrega si no estaba) o la hace admin. Va dentro de una transacción.
 * Devuelve la afiliación cuya organización dejó de administrar el equipo, si pasó.
 */
export async function sumarAlStaff({ tipo, entidadId, usuarioId, admin, roles, competencias, creadoPor, session }) {
  const { Entidad, Miembro } = TIPOS_STAFF[tipo];
  if (admin) {
    await Entidad.updateOne({ _id: entidadId }, { $addToSet: { administradores: usuarioId } }, { session });
    return tipo === 'equipo' ? apagarPorAdminPropio({ equipoId: entidadId, usuarioId, session }) : null;
  }
  const previo = await Miembro.findOne({ [tipo]: entidadId, usuarioId }).session(session);
  const miembro = previo || new Miembro({ [tipo]: entidadId, usuarioId, creadoPor, roles });
  if (previo) {
    // Alguien suspendido que vuelve arranca con los roles nuevos, sin recuperar los de antes.
    miembro.roles = previo.estado === 'activo' ? [...new Set([...rolesDe(previo), ...roles])] : roles;
    if (previo.estado !== 'activo') miembro.permisos = [];
  }
  miembro.estado = 'activo';
  await miembro.save({ session });
  if (tipo === 'organizacion' && roles.includes('organizador')) {
    const actuales = await Competencia.find({ organizacion: entidadId, administradores: usuarioId }).select('_id').session(session).lean();
    await fijarCompetenciasDe({
      organizacionId: entidadId, usuarioId, session, competencias: [...actuales.map((c) => c._id), ...(competencias || [])],
    });
  }
  return null;
}

/** Nombre y email de cada persona, por uid. */
export async function datosDeUsuarios(uids) {
  const usuarios = await Usuario.find({ _id: { $in: uids } }).select('nombre email').lean();
  return new Map(usuarios.map((u) => [String(u._id), { _id: String(u._id), nombre: u.nombre, email: u.email }]));
}
