/**
 * `YYYY-MM-DD` → medianoche UTC de ese día, o `null` si no es una fecha.
 *
 * Para lo que es del día y no del momento (un test, una evaluación): guardar la hora rompería los
 * índices únicos por día, y el jugador quedaría con dos valores para la misma jornada.
 */
export const aDia = (valor) => {
  if (!valor) return null;
  const texto = String(valor).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return null;
  const fecha = new Date(`${texto}T00:00:00.000Z`);
  return Number.isNaN(fecha.getTime()) ? null : fecha;
};
