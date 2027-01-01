export const TEAM_PERMISSION_VALUES = [
  'stats.capture',
  'stats.edit',
  'stats.view_private',
  // Lo que el staff anota sobre cada jugador (motivos de falta, estado físico, evaluaciones).
  // Aparte de `stats.view_private` porque ese también lo tiene el rol `jugador`.
  'players.view_private',
  'matches.manage',
  'lineup.manage',
  'trainings.manage',
  'members.manage',
  'team.settings.manage',
  'team.*',
];

/**
 * Lo que puede hacer la organización a la que le dieron el equipo. Afuera a propósito: lo que el
 * staff anota, alineación y resultados (si organiza la liga sería juez y parte), el staff y el borrado.
 */
export const PERMISOS_GESTION_ORGANIZACION = ['team.settings.manage', 'members.manage', 'trainings.manage'];

export const TEAM_MEMBER_ROLE_VALUES = [
  'jugador',
  'entrenador',
  'video_analista',
  'preparador_fisico',
  'community_manager',
  'sponsor_manager',
  'staff',
  'otro',
];

// Los roles de staff que se ofrecen hoy (el resto quedó de antes y sigue valiendo).
export const TEAM_STAFF_ROLES = ['entrenador', 'video_analista', 'preparador_fisico'];

export const TEAM_ROLE_PERMISSION_PRESETS = {
  jugador: ['stats.view_private'],
  entrenador: ['stats.capture', 'stats.edit', 'stats.view_private', 'players.view_private', 'lineup.manage', 'trainings.manage'],
  video_analista: ['stats.capture', 'stats.edit', 'stats.view_private', 'players.view_private'],
  // El preparador fisico organiza y toma asistencia de los entrenamientos: es literalmente
  // su trabajo, y hasta ahora el rol existia sin ningun permiso que se lo permitiera.
  preparador_fisico: ['stats.view_private', 'players.view_private', 'trainings.manage'],
  community_manager: [],
  sponsor_manager: [],
  staff: ['stats.capture'],
  otro: [],
};

export function resolveRolePermissions(rol = 'otro') {
  return TEAM_ROLE_PERMISSION_PRESETS[rol] || [];
}

/** `rol` puede ser uno o varios: los permisos de todos se suman. */
export function mergePermissions(rol, extraPermissions = []) {
  const presets = [].concat(rol || []).flatMap((r) => resolveRolePermissions(r));
  return [...new Set([...presets, ...(extraPermissions || [])])];
}

export function permissionImplies(permissions = [], requiredPermission) {
  if (!requiredPermission) return true;
  if (permissions.includes('team.*')) return true;
  return permissions.includes(requiredPermission);
}
