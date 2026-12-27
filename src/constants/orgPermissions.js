// constants/orgPermissions.js
export const ORG_PERMISSIONS = [
  'org.*',              // Todos los permisos de organización
  'org.view_private',    // Ver datos privados de organización
  'org.finances',       // Gestión financiera
  'org.settings.manage', // Configuración de organización
  'teams.manage',        // Gestionar equipos de la organización
  'teams.view',         // Ver equipos de la organización
  'teams.create',       // Crear nuevos equipos
  'events.manage',       // Gestionar eventos/competiciones
  'events.create',       // Crear nuevos eventos
  'matches.approve',    // Aprobar partidos
  'matches.referee',    // Arbitrar partidos
  'videos.manage',       // Cargar y ordenar los videos de sus competencias
  'stats.view_private', // Ver estadísticas privadas
  'stats.manage',       // Gestionar estadísticas de organización
];

// Los roles que se ofrecen hoy. «Admin» no es un rol de miembro: son `creadoPor` y
// `administradores` de la organización, y sólo ellos suman gente.
export const ORG_STAFF_ROLES = ['organizador', 'video_analista', 'planillero', 'arbitro'];

// Los demás quedaron de antes: siguen valiendo para quien ya los tiene, pero no se ofrecen más.
export const ORG_MEMBER_ROLE_VALUES = [
  ...ORG_STAFF_ROLES,
  'presidente',
  'secretario',
  'tesorero',
  'delegado',
  'coordinador',
  'staff',
];

export const ORG_ROLE_PERMISSION_PRESETS = {
  // Lo que puede hacer sale de las competencias que le asignan (Competencia.administradores).
  // `org.view_private` le deja ver el staff cargado, para repartir partidos.
  organizador: ['org.view_private', 'teams.view', 'stats.view_private'],
  video_analista: ['videos.manage', 'stats.manage', 'stats.view_private', 'teams.view'],
  // Planillero y árbitro sólo quedan cargados: trabajan en los partidos que les asignan.
  planillero: ['teams.view'],
  arbitro: ['matches.referee', 'teams.view'],

  presidente: ['org.*'], // Control total
  secretario: ['org.view_private', 'teams.manage', 'teams.view', 'events.manage', 'stats.view_private'],
  tesorero: ['org.view_private', 'org.finances', 'teams.view', 'stats.view_private'],
  delegado: ['teams.view', 'events.manage', 'matches.approve', 'stats.view_private'],
  coordinador: ['events.manage', 'events.create', 'teams.view', 'stats.view_private'],
  staff: ['org.view_private', 'teams.view'],
};

export function resolveOrgRolePermissions(rol = 'staff') {
  return ORG_ROLE_PERMISSION_PRESETS[rol] || [];
}

/** `rol` puede ser uno o varios: los permisos de todos se suman. */
export function mergeOrgPermissions(rol, extraPermissions = []) {
  const presets = [].concat(rol || []).flatMap((r) => resolveOrgRolePermissions(r));
  return [...new Set([...presets, ...(extraPermissions || [])])];
}

export function orgPermissionImplies(permissions = [], requiredPermission) {
  if (!requiredPermission) return true;
  if (permissions.includes('org.*')) return true;
  return permissions.includes(requiredPermission);
}
