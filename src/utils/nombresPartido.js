// utils/nombresPartido.js
//
// Nombres de equipo y de partido para las respuestas de estadísticas y "mis números".
//
// Un partido de fase no lleva `equipoLocal`/`equipoVisitante` poblados: su equipo sale de
// participacionFase -> participacionTemporada -> equipo. Por eso el nombre se resuelve con esta
// cadena y nunca con un texto genérico ("Local vs Visitante"). Si no hay forma de nombrar el
// partido devuelve null, y la UI muestra la competencia y la fecha.
//
// El partido tiene que venir con esas refs pobladas (ver `POPULATE_NOMBRES_PARTIDO`).

// Registra los modelos que el populate necesita; sin esto mongoose no conoce el path.
import '../models/Equipo/Equipo.js';
import '../models/Equipo/ParticipacionFase.js';
import '../models/Equipo/ParticipacionTemporada.js';

/** Populate que deja listo lo necesario para `nombreDeEquipo` y `nombrePartidoDesde`. */
export const POPULATE_NOMBRES_PARTIDO = [
  { path: 'equipoLocal', select: 'nombre' },
  { path: 'equipoVisitante', select: 'nombre' },
  {
    path: 'participacionFaseLocal',
    select: 'participacionTemporada',
    populate: { path: 'participacionTemporada', select: 'equipo', populate: { path: 'equipo', select: 'nombre' } },
  },
  {
    path: 'participacionFaseVisitante',
    select: 'participacionTemporada',
    populate: { path: 'participacionTemporada', select: 'equipo', populate: { path: 'equipo', select: 'nombre' } },
  },
];

/** Campos mínimos que tiene que traer el `select` del partido para resolver el nombre. */
export const CAMPOS_NOMBRES_PARTIDO =
  'fecha fechaConfirmada jornada nombrePartido equipoLocal equipoVisitante participacionFaseLocal participacionFaseVisitante';

/**
 * Nombre de un equipo de un partido. Primero el campo directo; si está vacío, la cadena
 * participacionFase -> participacionTemporada -> equipo.
 * @param {object} partido
 * @param {'local'|'visitante'} lado
 * @returns {string|null}
 */
export const nombreDeEquipo = (partido, lado) => {
  const directo = lado === 'local' ? partido?.equipoLocal?.nombre : partido?.equipoVisitante?.nombre;
  if (directo) return directo;
  const pf = lado === 'local' ? partido?.participacionFaseLocal : partido?.participacionFaseVisitante;
  return pf?.participacionTemporada?.equipo?.nombre || null;
};

/**
 * ¿Es el texto de relleno que se guardaba cuando no se conocían los equipos? Alcanza con que falte
 * uno ("Osos vs Visitante - Mixto - Foam"). Todavía hay partidos en la base con ese nombre.
 */
export const esNombreGenerico = (nombre) => /(^| - )Local vs | vs Visitante( - |$)/.test(nombre || '');

/** ¿El día del partido es real? Sin día definido se guarda una fecha de relleno (31-dic). */
export const tieneFechaConfirmada = (partido) =>
  Boolean(partido?.fecha) && partido.fechaConfirmada !== false && !/a confirmar/i.test(partido.jornada || '');

/**
 * Nombre a mostrar del partido: el guardado (si no es el de relleno), o "Local vs Visitante" con los nombres reales.
 * `null` si no hay forma de nombrarlo.
 * @param {object} partido
 * @returns {string|null}
 */
export const nombrePartidoDesde = (partido) => {
  if (partido?.nombrePartido && !esNombreGenerico(partido.nombrePartido)) return partido.nombrePartido;
  const local = nombreDeEquipo(partido, 'local');
  const visitante = nombreDeEquipo(partido, 'visitante');
  return local && visitante ? `${local} vs ${visitante}` : null;
};
