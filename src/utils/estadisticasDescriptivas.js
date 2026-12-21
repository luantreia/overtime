// utils/estadisticasDescriptivas.js
// Funciones puras de estadística descriptiva e inferencial básica (informe 22).
// Sin dependencias: no leen ni escriben la base.

const esNumero = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Resumen descriptivo de una lista de valores numéricos.
 * Ignora valores que no son números finitos (null, undefined, NaN).
 * - media y mediana: null si no hay valores.
 * - desvio: desvío estándar muestral (n-1); null si hay menos de 2 valores.
 */
export const resumen = (valores = []) => {
  const xs = (Array.isArray(valores) ? valores : []).filter(esNumero);
  const n = xs.length;
  if (n === 0) return { n: 0, media: null, mediana: null, desvio: null };

  const media = xs.reduce((acc, x) => acc + x, 0) / n;

  const ordenados = [...xs].sort((a, b) => a - b);
  const medio = Math.floor(n / 2);
  const mediana = n % 2 === 0 ? (ordenados[medio - 1] + ordenados[medio]) / 2 : ordenados[medio];

  let desvio = null;
  if (n >= 2) {
    const suma = xs.reduce((acc, x) => acc + (x - media) ** 2, 0);
    desvio = Math.sqrt(suma / (n - 1));
  }

  return { n, media, mediana, desvio };
};

/**
 * Intervalo de confianza de Wilson para una proporción (p. ej. % de victorias).
 * @param {number} exitos  cantidad de casos favorables (0 <= exitos <= n)
 * @param {number} n       cantidad total de casos
 * @param {number} z       valor z (1.96 ≈ 95 %)
 * @returns {{ low: number, high: number, p: number } | null} null si n no es positivo
 */
export const intervaloWilson = (exitos, n, z = 1.96) => {
  if (!esNumero(exitos) || !esNumero(n) || n <= 0) return null;
  if (exitos < 0 || exitos > n) return null;

  const p = exitos / n;
  const z2 = z * z;
  const denominador = 1 + z2 / n;
  const centro = (p + z2 / (2 * n)) / denominador;
  const margen = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denominador;

  return { low: Math.max(0, centro - margen), high: Math.min(1, centro + margen), p };
};
