// Reglas puras de detección de anomalías (solo lectura: no toca la base).

// Partido en `en_juego` sin actividad más de `umbralMs` milisegundos.
// El umbral lo pasa quien llama: el informe 33 propone 6 h, pero el criterio vigente de
// scripts/cerrarPartidosColgados.js es 7 días. Pendiente de decisión del dueño.
export function partidoColgado(partido, ahoraMs, umbralMs) {
  if (partido.estado !== 'en_juego') return false;
  const ultima = new Date(partido.updatedAt).getTime();
  if (Number.isNaN(ultima)) return false;
  return ahoraMs - ultima > umbralMs;
}

// Partido ranked finalizado sin deltas de rating aplicados.
export function rankedFinalizadoSinDeltas(partido) {
  return Boolean(partido.isRanked)
    && partido.estado === 'finalizado'
    && !(Array.isArray(partido.ratingDeltas) && partido.ratingDeltas.length > 0);
}

// Aplica todas las reglas y devuelve { anomalias: [{ regla, id, detalle }], total }.
export function chequearPartidos(partidos, { ahoraMs, umbralColgadoMs }) {
  const anomalias = [];
  for (const p of partidos) {
    const id = String(p._id ?? p.id ?? '');
    if (partidoColgado(p, ahoraMs, umbralColgadoMs)) {
      anomalias.push({ regla: 'partido_colgado', id, detalle: `en_juego sin actividad desde ${p.updatedAt}` });
    }
    if (rankedFinalizadoSinDeltas(p)) {
      anomalias.push({ regla: 'ranked_sin_deltas', id, detalle: 'finalizado ranked sin ratingDeltas' });
    }
  }
  return { anomalias, total: anomalias.length };
}
