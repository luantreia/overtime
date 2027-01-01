// Los partidos de LoD se arman en el momento y se juegan con estos dos equipos, que son los mismos en
// todas las LoD. Existen sólo para que el partido tenga local y visitante: no son clubes.
export const EQUIPO_ROJO = 'Ranked Rojo';
export const EQUIPO_AZUL = 'Ranked Azul';

/** Condición sobre `nombre` para que no salgan en listas ni buscadores de equipos. */
export const SIN_EQUIPOS_DE_COLOR = { $nin: [EQUIPO_ROJO, EQUIPO_AZUL] };
