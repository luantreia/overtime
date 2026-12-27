import ActividadRecurrente from '../models/Actividad/ActividadRecurrente.js';
import Entrenamiento from '../models/Equipo/Entrenamiento.js';
import AsistenciaEntrenamiento from '../models/Equipo/AsistenciaEntrenamiento.js';
import { contratosDelEquipo, jugadoresVigentes } from './plantelService.js';
import { diaEnZona, diasDelHorario, duracionEnMinutos, instanteEnZona, sumarDias, ZONA_POR_DEFECTO } from '../utils/horarioSemanal.js';

/**
 * Horarios fijos de entrenamiento: una ActividadRecurrente oculta con `equipo`. Cada semana sale de
 * ahí un Entrenamiento común, con su convocatoria. Se generan pocas semanas para no pedirle a nadie
 * que confirme un entrenamiento de dentro de tres meses.
 */
export const DIAS_ADELANTE = 28;

const zonaDe = (horario) => horario.zonaHoraria || ZONA_POR_DEFECTO;
const datosDe = (horario) => ({
  duracionMinutos: duracionEnMinutos(horario.horaInicio, horario.horaFin),
  lugar: horario.ubicacion || '',
  tipo: horario.tipoEntrenamiento || 'general',
  titulo: horario.nombre === 'Entrenamiento' ? '' : horario.nombre,
});

/** Crea lo que falta de cada horario. Se puede llamar las veces que sea: no repite ni revive lo borrado. */
export async function generarEntrenamientos(filtro = {}, ahora = new Date()) {
  const horarios = await ActividadRecurrente.find({ equipo: { $ne: null }, activa: true, ...filtro }).lean();
  if (!horarios.length) return 0;

  const yaEstan = new Set(
    (await Entrenamiento.find({ origenRecurrente: { $in: horarios.map((h) => h._id) }, diaOriginal: { $gte: sumarDias(ahora.toISOString().slice(0, 10), -2) } })
      .select('origenRecurrente diaOriginal').lean()).map((e) => `${e.origenRecurrente}|${e.diaOriginal}`)
  );
  const contratos = new Map();
  let creados = 0;

  for (const h of horarios) {
    const zona = zonaDe(h);
    const hoy = diaEnZona(ahora, zona);
    const limite = sumarDias(hoy, DIAS_ADELANTE);
    const dias = diasDelHorario(h.diaSemana, h.desde && h.desde > hoy ? h.desde : hoy, h.hasta && h.hasta < limite ? h.hasta : limite);
    for (const dia of dias) {
      if (yaEstan.has(`${h._id}|${dia}`) || h.excepciones?.includes(dia)) continue;
      const fecha = instanteEnZona(dia, h.horaInicio, zona);
      if (fecha <= ahora) continue;
      let entrenamiento;
      try {
        entrenamiento = await Entrenamiento.create({ ...datosDe(h), equipo: h.equipo, fecha, creadoPor: h.creadoPor, origenRecurrente: h._id, diaOriginal: dia });
      } catch (error) {
        if (error.code === 11000) continue; // otro pedido lo generó al mismo tiempo
        throw error;
      }
      creados += 1;
      const clave = String(h.equipo);
      if (!contratos.has(clave)) contratos.set(clave, await contratosDelEquipo(h.equipo));
      const jugadores = jugadoresVigentes(contratos.get(clave), fecha);
      if (jugadores.length) {
        // Si justo alguien respondió o se marcó asistencia, su fila ya existe y vale esa.
        await AsistenciaEntrenamiento.insertMany(jugadores.map((jugador) => ({ entrenamiento: entrenamiento._id, jugador })), { ordered: false })
          .catch((error) => { if (error.code !== 11000) throw error; });
      }
    }
  }
  return creados;
}

/** Para las lecturas: si la generación falla, igual se muestra lo que hay. */
export const generarSinFallar = (filtro) =>
  generarEntrenamientos(filtro).catch((e) => console.error('No se pudieron generar entrenamientos:', e.message));

/** Los que siguen al horario: futuros, sin asistencia y sin cambios propios de ese día. */
const pendientesDe = (horarioId, ahora) =>
  Entrenamiento.find({ origenRecurrente: horarioId, estado: 'programado', modificado: { $ne: true }, fecha: { $gt: ahora } }).select('diaOriginal').lean();

const borrar = async (ids) => {
  if (!ids.length) return;
  await AsistenciaEntrenamiento.deleteMany({ entrenamiento: { $in: ids } });
  await Entrenamiento.deleteMany({ _id: { $in: ids } });
};

/** Lleva los entrenamientos ya generados al horario nuevo. Si sólo cambia la hora, se conservan las respuestas. */
export async function aplicarCambioDeHorario(horario, { cambioDia }, ahora = new Date()) {
  const futuros = await pendientesDe(horario._id, ahora);
  const sobra = (e) => cambioDia || (horario.hasta && e.diaOriginal > horario.hasta);
  await borrar(futuros.filter(sobra).map((e) => e._id));
  const siguen = futuros.filter((e) => !sobra(e));
  if (siguen.length) {
    await Entrenamiento.bulkWrite(siguen.map((e) => ({
      updateOne: {
        filter: { _id: e._id },
        update: { $set: { ...datosDe(horario), fecha: instanteEnZona(e.diaOriginal, horario.horaInicio, zonaDe(horario)) } },
      },
    })));
  }
  await generarEntrenamientos({ _id: horario._id }, ahora);
}

/** Deja de repetirse: se van los que faltan y queda el historial. */
export async function terminarHorario(horario, ahora = new Date()) {
  await ActividadRecurrente.deleteOne({ _id: horario._id });
  const futuros = await Entrenamiento.find({ origenRecurrente: horario._id, estado: 'programado', fecha: { $gt: ahora } }).select('_id').lean();
  await borrar(futuros.map((e) => e._id));
}
