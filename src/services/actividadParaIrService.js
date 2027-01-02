// services/actividadParaIrService.js
//
// A qué puede ir alguien nuevo desde "Quiero ir", y cuándo. Sólo lo público y abierto a cualquiera.
// Las jornadas quedan afuera: figuran abiertas por defecto, pero las juegan los equipos de la liga.
import mongoose from 'mongoose';
import Actividad from '../models/Actividad/Actividad.js';
import ActividadRecurrente from '../models/Actividad/ActividadRecurrente.js';
import '../models/Sede/Sede.js';
import '../models/Organizacion.js';
import { diaEnZona, diasDelHorario, duracionEnMinutos, esDia, instanteEnZona, sumarDias, ZONA_POR_DEFECTO } from '../utils/horarioSemanal.js';

const DIAS_ADELANTE = 180;
const ABIERTA = { visibilidadPublica: { $ne: false }, abiertoA: 'cualquiera' };
const hora = (fecha, zona) => fecha.toLocaleTimeString('es-AR', { timeZone: zona, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const buscar = (Modelo, filtro) =>
  Modelo.findOne(filtro).populate('sede', 'nombre direccion coordenadas').populate('organizacion', 'nombre').lean();

/**
 * La actividad en una fecha concreta, o null si no se puede ir. En las semanales, si `dia` ya pasó o
 * no es su día, va la próxima: así un link viejo sigue sirviendo.
 */
export async function actividadParaIr(id, dia, ahora = new Date()) {
  if (typeof id !== 'string' || !mongoose.isObjectIdOrHexString(id)) return null;
  const semanal = await buscar(ActividadRecurrente, { ...ABIERTA, _id: id, equipo: null, activa: { $ne: false }, tipo: { $nin: ['jornada', 'entrenamiento'] } });
  const a = semanal ?? await buscar(Actividad, { ...ABIERTA, _id: id, fechaFin: { $gte: ahora }, tipo: { $ne: 'jornada' } });
  if (!a) return null;

  const zona = semanal?.zonaHoraria || ZONA_POR_DEFECTO;
  let inicio = a.fechaInicio;
  let fin = a.fechaFin;
  let fecha;
  if (semanal) {
    const hoy = diaEnZona(ahora, zona);
    const termina = (d) => new Date(+instanteEnZona(d, a.horaInicio, zona) + duracionEnMinutos(a.horaInicio, a.horaFin) * 60000);
    const limite = [sumarDias(hoy, DIAS_ADELANTE), a.hasta].filter(Boolean).sort()[0];
    const desde = [hoy, a.desde].filter(Boolean).sort().at(-1);
    const fechas = diasDelHorario(a.diaSemana, desde, limite).filter((d) => termina(d) > ahora && !a.excepciones?.includes(d));
    fecha = esDia(dia) && fechas.includes(dia) ? dia : fechas[0];
    if (!fecha) return null;
    inicio = instanteEnZona(fecha, a.horaInicio, zona);
    fin = termina(fecha);
  } else {
    fecha = diaEnZona(inicio, zona);
  }
  return {
    id: String(a._id),
    nombre: a.nombre,
    dia: fecha,
    horaInicio: semanal ? a.horaInicio : hora(inicio, zona),
    horaFin: semanal ? a.horaFin : hora(fin, zona),
    inicio,
    fin,
    descripcion: a.descripcion || '',
    organiza: a.organizacion?.nombre ?? '',
    sede: a.sede ?? null,
    ubicacion: a.ubicacion || '',
  };
}
