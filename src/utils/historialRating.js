// Serie temporal de rating a partir de deltas por partido. Funciones puras (sin DB).
// entradas: [{ fecha, delta }]. Devuelve [{ fecha, delta, ratingAcumulado }] ordenado por fecha.
// Limitación: no contempla reversiones (revertRankedResult); el acumulado puede diferir del rating real.
export function acumularHistorial(entradas, ratingInicial = 1500) {
  const ordenadas = [...entradas].sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
  let acumulado = ratingInicial;
  return ordenadas.map(({ fecha, delta }) => {
    acumulado += Number(delta) || 0;
    return { fecha, delta: Number(delta) || 0, ratingAcumulado: acumulado };
  });
}

export const LIMITE_HISTORIAL_DEFAULT = 100;
export const LIMITE_HISTORIAL_MAX = 500;

// Valida el id de jugador: ObjectId de 24 caracteres hexadecimales.
// Devuelve null si es válido, o un objeto de error { codigo, detalle } si no.
export function validarIdHistorial(id) {
  if (typeof id === 'string' && /^[a-fA-F0-9]{24}$/.test(id)) return null;
  return { codigo: 'ID_INVALIDO', detalle: { id } };
}

// Parsea el query `limite`. Ausente o vacío → default (100). Entero entre 1 y 500.
// Devuelve { limite } si es válido, o { codigo, detalle } si no (el route responde 400).
export function parsearLimiteHistorial(raw) {
  if (raw === undefined || raw === null || raw === '') return { limite: LIMITE_HISTORIAL_DEFAULT };
  const texto = String(raw).trim();
  const n = Number(texto);
  if (!/^\d+$/.test(texto) || !Number.isInteger(n) || n < 1 || n > LIMITE_HISTORIAL_MAX) {
    return { codigo: 'LIMITE_INVALIDO', detalle: { limite: raw, min: 1, max: LIMITE_HISTORIAL_MAX } };
  }
  return { limite: n };
}

// Devuelve los últimos `limite` puntos de la serie. El ratingAcumulado de cada punto
// ya viene calculado sobre la serie completa, así que recortar no altera los valores.
export function recortarHistorial(serie, limite) {
  return serie.length <= limite ? serie : serie.slice(serie.length - limite);
}
