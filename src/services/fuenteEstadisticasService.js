// services/fuenteEstadisticasService.js
//
// Regla única de "qué fuente cuenta para un partido": la oficial de la competencia o la planilla
// propia del equipo. Un partido nunca mezcla las dos (sumarían al mismo jugador dos veces).
// Si sólo hay una fuente con datos, esa. Si hay las dos, manda `PlanillaEquipo.fuentePreferida`.
// Sin datos en ninguna, `null`: el partido sigue existiendo en los conteos, sin filas de jugador.
//
// Es una función pura a propósito: la usan filasAnaliticasService (DT) y el resumen del jugador,
// y los tests la cubren sin base de datos.

/**
 * @param {{ hayOficial: boolean, hayPlanilla: boolean, fuentePreferida?: string | null }} entrada
 * @returns {'oficial' | 'planilla' | null}
 */
export function resolverFuentePartido({ hayOficial, hayPlanilla, fuentePreferida }) {
  if (hayOficial && hayPlanilla) {
    return fuentePreferida === 'planilla' ? 'planilla' : 'oficial';
  }
  if (hayOficial) return 'oficial';
  if (hayPlanilla) return 'planilla';
  return null;
}
