// Promedio contraído hacia una media global (shrinkage). Función pura.
// exitos: éxitos observados; n: cantidad de observaciones; mediaGlobal: tasa de referencia (0..1);
// pesoPrior: peso de la referencia en observaciones equivalentes (lo define el dueño, sin default).
export function promedioContraido(exitos, n, mediaGlobal, pesoPrior) {
  if (typeof pesoPrior !== 'number' || pesoPrior < 0) {
    throw new Error('pesoPrior debe ser un número >= 0');
  }
  return (exitos + pesoPrior * mediaGlobal) / (n + pesoPrior);
}

// Mínimo de partidos para mostrar una tasa en un ranking. Parámetro explícito, sin default.
export function cumpleMinimoPartidos(n, minimo) {
  return n >= minimo;
}
