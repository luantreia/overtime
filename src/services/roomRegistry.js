// Registro en memoria de salas de broadcast (roomId → { matchId, label }) y del último
// marcador emitido por partido. Se pierde al reiniciar el proceso (ver informe 04/05).

export const roomRegistry = new Map();

// matchId → { data, ts }
export const ultimoMarcador = new Map();
export const MARCADOR_TTL_MS = 12 * 60 * 60 * 1000;

// Limpieza: marcadores vencidos y salas sin sockets conectados que no tienen partido asignado.
// `salaTieneSockets(roomId)` decide si la sala tiene clientes (en server.js usa io.sockets.adapter).
export function limpiarRegistros({ ahora = Date.now(), salaTieneSockets }) {
  for (const [id, m] of ultimoMarcador) {
    if (ahora - m.ts > MARCADOR_TTL_MS) ultimoMarcador.delete(id);
  }
  for (const [roomId, entry] of roomRegistry) {
    if (!salaTieneSockets(roomId) && !entry.matchId) roomRegistry.delete(roomId);
  }
}
