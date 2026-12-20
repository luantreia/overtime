// middleware/permisosInscripcion.js
//
// Permisos para las rutas de inscripción (equipo en temporada/fase, jugador en temporada/
// competencia/fase) y para el vínculo equipo-partido. Antes bastaba con estar logueado:
// cualquiera inscribía, editaba o borraba lo de cualquier equipo (auditoría 2026-12-20, #4).
//
// Regla: pasa el admin global, quien administra el EQUIPO involucrado (creador, admins o
// miembro con permiso) o quien gestiona la COMPETENCIA (creador, admins u org con permiso).
// Para equipo-partido, la regla de partido (hasMatchPermission), que ya cubre amistosos.
//
// Requiere verificarToken + cargarRolDesdeBD antes.
import mongoose from 'mongoose';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import ParticipacionFase from '../models/Equipo/ParticipacionFase.js';
import JugadorTemporada from '../models/Jugador/JugadorTemporada.js';
import { hasTeamPermission } from '../services/teamPermissionService.js';
import {
  hasCompetenciaPermission,
  getCompetenciaIdFromTemporada,
  getCompetenciaIdFromFase,
} from '../services/competenciaPermissionService.js';
import { hasMatchPermission } from '../services/matchPermissionService.js';

const { Types } = mongoose;
const valido = (id) => id && Types.ObjectId.isValid(String(id));

// Los contexto*() devuelven null si la entidad no existe (=> 404 en el middleware).

/** { equipoId, competenciaId } a partir de equipo + temporada sueltos (altas). */
export async function contextoEquipoTemporada(equipoId, temporadaId) {
  return { equipoId: valido(equipoId) ? equipoId : null, competenciaId: await getCompetenciaIdFromTemporada(temporadaId) };
}

/** { equipoId, competenciaId } a partir de una ParticipacionTemporada. */
export async function contextoDeParticipacionTemporada(ptId) {
  if (!valido(ptId)) return null;
  const pt = await ParticipacionTemporada.findById(ptId).select('equipo temporada').lean();
  if (!pt) return null;
  return { equipoId: pt.equipo, competenciaId: await getCompetenciaIdFromTemporada(pt.temporada) };
}

/** { equipoId, competenciaId } a partir de una ParticipacionFase. */
export async function contextoDeParticipacionFase(pfId) {
  if (!valido(pfId)) return null;
  const pf = await ParticipacionFase.findById(pfId).select('participacionTemporada fase').lean();
  if (!pf) return null;
  const ctx = (await contextoDeParticipacionTemporada(pf.participacionTemporada)) || {};
  return { equipoId: ctx.equipoId, competenciaId: ctx.competenciaId || (await getCompetenciaIdFromFase(pf.fase)) };
}

/** { equipoId, competenciaId } a partir de un JugadorTemporada. */
export async function contextoDeJugadorTemporada(jtId) {
  if (!valido(jtId)) return null;
  const jt = await JugadorTemporada.findById(jtId).select('participacionTemporada').lean();
  return jt ? (await contextoDeParticipacionTemporada(jt.participacionTemporada)) || {} : null;
}

async function puede(user, { equipoId, competenciaId, partidoId }, { soloCompetencia = false } = {}) {
  if (user?.rol === 'admin') return true;
  const usuarioId = user?.uid;
  if (!usuarioId) return false;
  if (partidoId && (await hasMatchPermission({ partidoId: String(partidoId), usuarioId, rolGlobal: user.rol, permission: 'match.resultado' }))) return true;
  if (competenciaId && (await hasCompetenciaPermission({ competenciaId: String(competenciaId), usuarioId, rolGlobal: user.rol, permission: 'teams.manage' }))) return true;
  if (!soloCompetencia && equipoId && (await hasTeamPermission({ equipoId: String(equipoId), usuarioId, rolGlobal: user.rol, permission: 'members.manage' }))) return true;
  return false;
}

/**
 * Middleware: `resolver(req)` devuelve { equipoId?, competenciaId?, partidoId? } (o null si la
 * entidad no existe => 404). `soloCompetencia` ignora al admin del equipo (p. ej. borrar una
 * inscripción es decisión del organizador).
 */
export const requierePermisoInscripcion = (resolver, opciones = {}) => async (req, res, next) => {
  try {
    const ctx = await resolver(req);
    if (ctx === null) return res.status(404).json({ error: 'No encontrado' });
    if (await puede(req.user, ctx || {}, opciones)) return next();
    return res.status(403).json({ error: 'No tenés permisos sobre este equipo o competencia' });
  } catch (error) {
    console.error('Error validando permisos de inscripción:', error);
    return res.status(500).json({ error: 'Error interno validando permisos' });
  }
};
