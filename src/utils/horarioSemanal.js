/**
 * Cuentas de los horarios fijos ("martes a las 20"). Un día es 'YYYY-MM-DD' en la zona del horario:
 * el servidor corre en UTC y un entrenamiento de las 22 en Argentina ya es el día siguiente allá.
 */
export const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
export const ZONA_POR_DEFECTO = 'America/Argentina/Buenos_Aires';

export const esHora = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
export const esDia = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && sumarDias(v, 0) === v;
export const esZona = (v) => {
  try {
    return typeof v === 'string' && !!new Intl.DateTimeFormat('en', { timeZone: v });
  } catch {
    return false;
  }
};

export function sumarDias(dia, cantidad) {
  const d = new Date(`${dia}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + cantidad);
  return d.toISOString().slice(0, 10);
}

const partes = (fecha, zona) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zona, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(fecha).map((p) => [p.type, p.value])
  );

export function diaEnZona(fecha, zona) {
  const p = partes(fecha, zona);
  return `${p.year}-${p.month}-${p.day}`;
}

const desfase = (ms, zona) => {
  const p = partes(new Date(ms), zona);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
};

/** El instante en que son las `hora` del `dia` en esa zona (contempla el horario de verano). */
export function instanteEnZona(dia, hora, zona) {
  const pared = Date.parse(`${dia}T${hora}:00Z`);
  const primero = pared - desfase(pared, zona);
  return new Date(pared - desfase(primero, zona));
}

/** Los días de `desde` a `hasta` (inclusive) que caen en ese día de la semana. */
export function diasDelHorario(diaSemana, desde, hasta) {
  const buscado = DIAS_SEMANA.indexOf(diaSemana);
  if (buscado < 0) return [];
  const actual = new Date(`${desde}T00:00:00Z`).getUTCDay();
  const dias = [];
  for (let dia = sumarDias(desde, (buscado - actual + 7) % 7); dia <= hasta; dia = sumarDias(dia, 7)) dias.push(dia);
  return dias;
}

/** Si termina "antes" de empezar, cruza la medianoche. */
export function duracionEnMinutos(horaInicio, horaFin) {
  const min = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
  return ((min(horaFin) - min(horaInicio) + 1440) % 1440) || 1440;
}
