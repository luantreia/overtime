// services/ocupacionSedeService.js
//
// Las actividades (LoD, talleres, eventos) que ocupan unas sedes alrededor de un momento, sean de quien
// sean. Las canchas no se cargan en una actividad, así que valen para toda la sede. Los partidos y las
// jornadas con programa no van acá: ya se comparan partido por partido.
import Actividad from '../models/Actividad/Actividad.js';
import ActividadRecurrente from '../models/Actividad/ActividadRecurrente.js';
import { diaEnZona, diasDelHorario, duracionEnMinutos, instanteEnZona, sumarDias, ZONA_POR_DEFECTO } from '../utils/horarioSemanal.js';

/** El nombre de una actividad oculta sólo lo ve quien la organiza; los demás saben que la sede está ocupada. */
export async function actividadesEnSedes({ sedes, organizacionId, desde, hasta }) {
  if (!sedes.length) return [];
  const [sueltas, semanales] = await Promise.all([
    // Las fechas que nacen de una actividad semanal ya salen de `semanales`.
    Actividad.find({ sede: { $in: sedes }, origenRecurrente: null, programa: null, fechaInicio: { $lt: hasta }, fechaFin: { $gt: desde } })
      .select('nombre sede organizacion visibilidadPublica fechaInicio fechaFin').lean(),
    ActividadRecurrente.find({ sede: { $in: sedes }, equipo: null, tipo: { $ne: 'entrenamiento' }, activa: { $ne: false } })
      .select('nombre sede organizacion visibilidadPublica zonaHoraria desde hasta excepciones diaSemana horaInicio horaFin').lean(),
  ]);
  const fechas = semanales.flatMap((s) => {
    const zona = s.zonaHoraria || ZONA_POR_DEFECTO;
    // Desde el día anterior: la que cruza la medianoche sigue ocupando la sede.
    return diasDelHorario(s.diaSemana, sumarDias(diaEnZona(desde, zona), -1), diaEnZona(hasta, zona))
      .filter((dia) => (!s.desde || dia >= s.desde) && (!s.hasta || dia <= s.hasta) && !s.excepciones?.includes(dia))
      .map((dia) => {
        const fechaInicio = instanteEnZona(dia, s.horaInicio, zona);
        return { ...s, fechaInicio, fechaFin: new Date(+fechaInicio + duracionEnMinutos(s.horaInicio, s.horaFin) * 60000) };
      })
      .filter((a) => a.fechaInicio < hasta && a.fechaFin > desde);
  });
  return [...sueltas, ...fechas].sort((a, b) => a.fechaInicio - b.fechaInicio).map((a) => ({
    nombre: a.visibilidadPublica !== false || (a.organizacion && String(a.organizacion) === String(organizacionId)) ? a.nombre : null,
    sede: String(a.sede), fechaInicio: a.fechaInicio, fechaFin: a.fechaFin,
  }));
}
