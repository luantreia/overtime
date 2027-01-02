// services/agendaAfiliadosService.js
//
// Actividades públicas y sedes propias de una organización y de toda su cadena de afiliados, cada una
// con su origen. Lo que uno de los dos lados ocultó en una afiliación no pasa por ella, y tampoco lo
// que llega de más abajo. Los entrenamientos no salen nunca, ni los abiertos: son de cada equipo.
import Afiliacion from '../models/Organizacion/Afiliacion.js';
import Organizacion from '../models/Organizacion.js';
import Actividad from '../models/Actividad/Actividad.js';
import ActividadRecurrente from '../models/Actividad/ActividadRecurrente.js';
import Sede from '../models/Sede/Sede.js';
import { diaEnZona, ZONA_POR_DEFECTO } from '../utils/horarioSemanal.js';

const MAX_EVENTOS = 50;

/** De quién se puede mostrar `que` ('actividades' | 'sedes'): Map de id → nombre. null = la propia organización. */
async function origenes(organizacionId, que) {
  const organizaciones = new Map([[String(organizacionId), null]]);
  const equipos = new Map();
  let nivel = [String(organizacionId)];
  while (nivel.length) {
    const filas = await Afiliacion.find({
      organizacion: { $in: nivel },
      estado: 'activa',
      [`oculta.afiliado.${que}`]: { $ne: true },
      [`oculta.organizacion.${que}`]: { $ne: true },
    }).select('equipo afiliada').populate('equipo', 'nombre').populate('afiliada', 'nombre activa').lean();
    nivel = [];
    for (const { equipo, afiliada } of filas) {
      if (equipo) equipos.set(String(equipo._id), equipo.nombre);
      if (!afiliada || afiliada.activa === false || organizaciones.has(String(afiliada._id))) continue;
      organizaciones.set(String(afiliada._id), afiliada.nombre);
      nivel.push(String(afiliada._id));
    }
  }
  return { organizaciones, equipos };
}

/** `de`: el nombre de quien la organiza o es dueño; null si es la organización consultada. */
export async function agendaDeOrganizacion(organizacionId, ahora = new Date()) {
  if (!(await Organizacion.exists({ _id: organizacionId }))) return null;
  const [deActividades, deSedes] = await Promise.all([origenes(organizacionId, 'actividades'), origenes(organizacionId, 'sedes')]);
  const publica = { organizacion: { $in: [...deActividades.organizaciones.keys()] }, visibilidadPublica: { $ne: false } };
  const hoy = diaEnZona(ahora, ZONA_POR_DEFECTO);
  const [semanales, eventos, sedes] = await Promise.all([
    ActividadRecurrente.find({
      ...publica, equipo: null, tipo: { $ne: 'entrenamiento' }, activa: { $ne: false }, $or: [{ hasta: null }, { hasta: { $gte: hoy } }],
    }).select('nombre tipo organizacion sede ubicacion descripcion abiertoA diaSemana horaInicio horaFin').populate('sede', 'nombre direccion coordenadas').lean(),
    // Las fechas que nacen de una actividad semanal ya están en `semanales`.
    Actividad.find({ ...publica, origenRecurrente: null, fechaFin: { $gte: ahora } })
      .select('nombre tipo organizacion sede ubicacion descripcion abiertoA fechaInicio fechaFin').sort({ fechaInicio: 1 }).limit(MAX_EVENTOS).populate('sede', 'nombre direccion coordenadas').lean(),
    Sede.find({ $or: [{ organizacion: { $in: [...deSedes.organizaciones.keys()] } }, { equipo: { $in: [...deSedes.equipos.keys()] } }] })
      .select('organizacion equipo').lean(),
  ]);
  const conOrigen = ({ organizacion, ...a }) => ({ ...a, de: deActividades.organizaciones.get(String(organizacion)) ?? null });
  return {
    semanales: semanales.map(conOrigen),
    eventos: eventos.map(conOrigen),
    sedes: sedes.map((s) => ({
      _id: s._id,
      de: (s.organizacion ? deSedes.organizaciones.get(String(s.organizacion)) : deSedes.equipos.get(String(s.equipo))) ?? null,
    })),
  };
}
