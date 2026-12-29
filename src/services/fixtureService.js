// services/fixtureService.js
//
// Crea los partidos de una fase con sus EquipoPartido. Lo usan "Generar fixture" y el alta guiada.
import Partido from '../models/Partido/Partido.js';
import EquipoPartido from '../models/Equipo/EquipoPartido.js';
import ParticipacionFase from '../models/Equipo/ParticipacionFase.js';
import '../models/Equipo/ParticipacionTemporada.js';
import '../models/Equipo/Equipo.js';
import { generarFixturePorTipo } from '../utils/generadorFixturePorTipo.js';

const errorCon = (status, mensaje) => Object.assign(new Error(mensaje), { status });

export const participacionesParaFixture = (faseId, session = null) =>
  ParticipacionFase.find({ fase: faseId })
    .populate({ path: 'participacionTemporada', populate: { path: 'equipo', select: 'nombre escudo tipo pais' } })
    .session(session)
    .lean();

/**
 * Los partidos salen con `fechaConfirmada: false`: la fecha es sólo un lugar donde caer hasta que
 * la organización ponga el día, y sin esa marca aparecían todos como partidos de hoy.
 *
 * Con `session`, si algo falla lo deshace la transacción; sin ella, se borra lo ya insertado.
 * @returns {Promise<number>} cantidad de partidos a jugar
 */
export async function crearFixture({ fase, competencia, temporadaId, uid, fecha = new Date(), session = null }) {
  const participaciones = await participacionesParaFixture(fase._id, session);
  if (participaciones.length < 2) throw errorCon(400, 'Se necesitan al menos 2 equipos para generar partidos');

  const partidos = generarFixturePorTipo(fase, participaciones, {
    competencia: competencia._id,
    temporada: temporadaId,
    fase: fase._id,
    estado: 'programado',
    creadoPor: uid,
    categoria: competencia.categoria,
    modalidad: competencia.modalidad,
    fecha,
    fechaConfirmada: false,
  }).filter((p) => (p.equipoLocal || p.equipoVisitante || p.llave) && p.fecha && p.categoria && p.modalidad);
  if (partidos.length === 0) throw errorCon(400, 'No se generaron partidos válidos');

  const guardados = await Partido.insertMany(partidos, { session });
  const lados = guardados.flatMap((p) => [
    p.equipoLocal && { partido: p._id, equipo: p.equipoLocal, participacionFase: p.participacionFaseLocal, esLocal: true, creadoPor: uid },
    p.equipoVisitante && { partido: p._id, equipo: p.equipoVisitante, participacionFase: p.participacionFaseVisitante, esLocal: false, creadoPor: uid },
  ].filter(Boolean));

  try {
    await EquipoPartido.insertMany(lados, { session });
  } catch (error) {
    if (!session) {
      const ids = guardados.map((p) => p._id);
      await EquipoPartido.deleteMany({ partido: { $in: ids } }).catch(() => {});
      await Partido.deleteMany({ _id: { $in: ids } }).catch(() => {});
    }
    throw error;
  }
  // Los que pasan de ronda sin jugar se guardan ya finalizados: no son partidos a jugar.
  return guardados.filter((p) => p.estado !== 'finalizado').length;
}
