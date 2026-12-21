// utils/transicionesPartido.js
// Reglas de transición de Partido.estado (DECISIONES.md, "API y estados", 2026-12-21):
//   - `finalizado` no se reabre. Una corrección va por SolicitudEdicion.
//   - `cancelado` es terminal. Para volver a jugar, se crea un partido nuevo.
// Transiciones entre programado / en_juego / suspendido: NO decididas todavía (informe 03).
// Por ahora quedan permitidas; no inventar reglas acá sin decisión del dueño.

export const ESTADOS_TERMINALES_PARTIDO = Object.freeze({
  finalizado: 'Un partido finalizado no se reabre; la corrección va por una solicitud de edición.',
  cancelado: 'Un partido cancelado es terminal; para volver a jugarlo, crear un partido nuevo.',
});

/**
 * Devuelve null si el cambio de `desde` a `hacia` está permitido, o un objeto con el motivo.
 * Un cambio al mismo estado (no-op) siempre está permitido.
 */
export const validarTransicionPartido = (desde, hacia) => {
  if (hacia === undefined || hacia === null || desde === hacia) return null;
  if (Object.prototype.hasOwnProperty.call(ESTADOS_TERMINALES_PARTIDO, desde)) {
    return { desde, hacia, motivo: ESTADOS_TERMINALES_PARTIDO[desde] };
  }
  return null;
};
