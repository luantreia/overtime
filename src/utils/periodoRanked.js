// La temporada del ranking es el cuarto del calendario ('2027-Q1'), igual para todas las competencias
// ranked. Sale de la fecha del partido en hora argentina. No es el modelo Temporada, que es la
// edición de un torneo (fases, equipos, ganador).

// Primera temporada por cuartos. Las anteriores conservan la tabla que tenían (ver temporadasPrevias).
export const PRIMER_PERIODO = '2027-Q1';
export const RATING_INICIAL = 1500;
// Reinicio parcial: cuánto de la distancia a 1500 se conserva al empezar un cuarto.
export const ARRASTRE_PERIODO = 0.5;

const formato = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit',
});

export function periodoDeFecha(fecha) {
  if (!fecha) return null;
  const d = new Date(fecha);
  if (Number.isNaN(d.getTime())) return null;
  const partes = Object.fromEntries(formato.formatToParts(d).map((p) => [p.type, p.value]));
  return `${partes.year}-Q${Math.ceil(Number(partes.month) / 3)}`;
}

export const periodoActual = () => periodoDeFecha(Date.now());

export const esPeriodoValido = (p) => typeof p === 'string' && /^\d{4}-Q[1-4]$/.test(p);

/** Límites del cuarto en hora argentina (UTC-3): desde inclusive, hasta exclusivo. */
export function rangoDePeriodo(periodo) {
  const anio = Number(periodo.slice(0, 4));
  const mes = (Number(periodo.slice(6)) - 1) * 3;
  return { desde: new Date(Date.UTC(anio, mes, 1, 3)), hasta: new Date(Date.UTC(anio, mes + 3, 1, 3)) };
}

/** El cuarto con la forma de una temporada, para que las pantallas lo listen igual. */
export function temporadaDePeriodo(periodo) {
  const { desde, hasta } = rangoDePeriodo(periodo);
  return {
    _id: periodo, nombre: `${periodo.slice(5)} ${periodo.slice(0, 4)}`, fechaInicio: desde, fechaFin: new Date(hasta - 1),
  };
}

// Un partido de la última noche se puede terminar de cargar al día siguiente.
const GRACIA_CIERRE_MS = 24 * 60 * 60 * 1000;

/** Una temporada terminada queda congelada: ningún partido, corrección ni herramienta cambia su tabla. */
export const periodoCerrado = (periodo) =>
  Boolean(periodo) && Date.now() >= rangoDePeriodo(periodo).hasta.getTime() + GRACIA_CIERRE_MS;

export function ratingInicialDePeriodo(ratingAnterior) {
  if (typeof ratingAnterior !== 'number') return RATING_INICIAL;
  return Math.round((RATING_INICIAL + (ratingAnterior - RATING_INICIAL) * ARRASTRE_PERIODO) * 10) / 10;
}
