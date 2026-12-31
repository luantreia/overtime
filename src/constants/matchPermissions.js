// constants/matchPermissions.js
//
// Permisos acotados a UN partido (o a todos los de una fase). Existen porque las otras dos capas
// —MiembroEquipo y MiembroOrganizacion— cuelgan de una entidad durable, y un planillero no es
// ninguna de las dos cosas: trabaja en un partido puntual y normalmente es neutral, no pertenece
// a ninguno de los dos equipos.

export const MATCH_PERMISSION_VALUES = [
  'match.lineup',        // cargar quiénes jugaron
  'match.sets',          // cargar sets y sus resultados
  'match.resultado',     // cargar/corregir el marcador del partido
  'match.stats',         // cargar estadísticas individuales
  'match.view_private',  // ver datos no públicos del partido
  'match.video',         // cargar los videos del partido
  'match.broadcast',     // cámaras, gráficos y sala de transmisión
  'match.*',
];

export const MATCH_MEMBER_ROLE_VALUES = [
  'planillero',
  'arbitro',          // árbitro principal
  'arbitro_segundo',
  'arbitro_linea',
  'cronometrista',
  'mesa',
  'transmision',
  'veedor',
];

export const MATCH_ROLE_PERMISSION_PRESETS = {
  // El planillero carga la planilla completa: quiénes jugaron, los sets y el resultado.
  planillero: ['match.lineup', 'match.sets', 'match.resultado', 'match.view_private'],
  arbitro: ['match.resultado', 'match.sets', 'match.view_private'],
  arbitro_segundo: ['match.resultado', 'match.sets', 'match.view_private'],
  // Dirige desde la línea: no carga nada, pero figura y ve el partido.
  arbitro_linea: ['match.view_private'],
  // El reloj se maneja con el mismo permiso que los sets.
  cronometrista: ['match.sets', 'match.view_private'],
  mesa: ['match.sets', 'match.stats', 'match.view_private'],
  transmision: ['match.broadcast', 'match.video', 'match.view_private'],
  veedor: ['match.view_private'],
};

/** Puestos del cuerpo arbitral de un partido y cuántas personas entran en cada uno. */
export const CUERPO_ARBITRAL = { arbitro: 1, arbitro_segundo: 1, arbitro_linea: 4, cronometrista: 1, planillero: 3, mesa: 2 };

/** Los que dirigen: nadie ocupa dos de estos en el mismo partido. */
export const ROLES_ARBITRO = ['arbitro', 'arbitro_segundo', 'arbitro_linea'];

export const NOMBRE_ROL_PARTIDO = {
  arbitro: 'Árbitro principal',
  arbitro_segundo: 'Segundo árbitro',
  arbitro_linea: 'Juez de línea',
  cronometrista: 'Cronometrista',
  planillero: 'Planillero',
  mesa: 'Mesa',
  transmision: 'Transmisión',
  veedor: 'Veedor',
};

export function resolveMatchRolePermissions(rol = 'veedor') {
  return MATCH_ROLE_PERMISSION_PRESETS[rol] || [];
}

export function mergeMatchPermissions(rol, extraPermissions = []) {
  const preset = resolveMatchRolePermissions(rol);
  return [...new Set([...(preset || []), ...(extraPermissions || [])])];
}

export function matchPermissionImplies(permissions = [], requiredPermission) {
  if (!requiredPermission) return true;
  if (permissions.includes('match.*')) return true;
  // Quien carga el resultado siempre pudo cargar también el video del partido.
  if (requiredPermission === 'match.video' && permissions.includes('match.resultado')) return true;
  return permissions.includes(requiredPermission);
}
