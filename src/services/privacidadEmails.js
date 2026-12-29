// services/privacidadEmails.js
//
// Las rutas públicas (las usa el portal de hinchas) no exigen login, pero el email de una persona
// sólo lo ven un Super Admin y quienes gestionan esa entidad. El resto recibe `_id` y nombre.
import Usuario from '../models/Usuario.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { hasCompetenciaPermission } from './competenciaPermissionService.js';
import { hasOrgPermission } from './orgPermissionService.js';
import { hasTeamPermission } from './teamPermissionService.js';

/** El uid y el rol (leído de la BD) si la petición trae un token válido; si no, null. */
export async function usuarioOpcional(req) {
  const token = req.headers.authorization?.split('Bearer ')[1];
  if (!token) return null;
  try {
    const decoded = verifyAccessToken(token);
    const usuario = await Usuario.findById(decoded.sub).select('rol').lean();
    if (!usuario) return null;
    return { uid: String(decoded.sub), rol: (usuario.rol || '').toLowerCase() };
  } catch {
    return null;
  }
}

const PUEDE_VER = {
  competencia: (id, quien) => hasCompetenciaPermission({ competenciaId: id, ...quien, permission: 'org.view_private' }),
  organizacion: (id, quien) => hasOrgPermission({ organizacionId: id, ...quien, permission: 'org.view_private' }),
  equipo: (id, quien) => hasTeamPermission({ equipoId: id, ...quien, permission: 'players.view_private' }),
  jugador: (_id, { usuarioId, rolGlobal }, jugador) => rolGlobal === 'admin'
    || [jugador.userId, jugador.creadoPor, ...(jugador.administradores || [])]
      .some((persona) => persona && String(persona._id || persona) === usuarioId),
};

/**
 * Los administradores de una entidad tal como puede verlos quien pregunta.
 * `solicitante` es lo que devuelve `usuarioOpcional`; `entidad.administradores` puede venir
 * populado o con los ids sueltos.
 */
export async function administradoresVisibles(tipo, entidad, solicitante) {
  const administradores = (entidad.administradores || []).filter(Boolean);
  const ve = Boolean(solicitante) && await PUEDE_VER[tipo](
    String(entidad._id),
    { usuarioId: solicitante.uid, rolGlobal: solicitante.rol },
    entidad,
  );
  return administradores.map((a) => {
    if (typeof a !== 'object') return a;
    return ve ? { _id: a._id, nombre: a.nombre, email: a.email } : { _id: a._id, nombre: a.nombre };
  });
}
