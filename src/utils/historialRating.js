// Serie temporal de rating a partir de deltas por partido. Función pura.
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
