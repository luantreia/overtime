// Períodos del ranking: cuartos del calendario ('2027-Q1'), iguales para todas las competencias.
// El período sale de la fecha del partido en hora argentina, no de la Temporada: la Temporada es
// la edición del torneo (fases, equipos, ganador) y puede cruzar dos cuartos.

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

export const esPeriodoValido = (p) => typeof p === 'string' && /^\d{4}-Q[1-4]$/.test(p);

export function ratingInicialDePeriodo(ratingAnterior) {
  if (typeof ratingAnterior !== 'number') return RATING_INICIAL;
  return Math.round((RATING_INICIAL + (ratingAnterior - RATING_INICIAL) * ARRASTRE_PERIODO) * 10) / 10;
}
