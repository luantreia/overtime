/**
 * Qué permiso pide cada campo al editar un partido. Fecha, equipos, fase o competencia son de quien
 * organiza (`match.gestion`, que no lo trae ningún rol de partido: sólo quien gestiona la competencia
 * o el partido): el planillero y el árbitro cargan lo que pasa en la cancha.
 */
const GRUPOS = {
  'match.sets': ['marcadorLocal', 'marcadorVisitante', 'timerMatchValue', 'timerMatchRunning', 'timerMatchLastUpdate', 'period'],
  'match.resultado': ['estado', 'marcadorModificadoManualmente', 'modoEstadisticas', 'modoVisualizacion'],
  'match.video': ['videoUrl'],
};
const PERMISO_DE = new Map(Object.entries(GRUPOS).flatMap(([permiso, campos]) => campos.map((c) => [c, permiso])));

export function permisosParaEditar(body = {}) {
  const permisos = new Set(Object.keys(body || {}).map((campo) => PERMISO_DE.get(campo) || 'match.gestion'));
  return permisos.size ? [...permisos] : ['match.resultado'];
}
