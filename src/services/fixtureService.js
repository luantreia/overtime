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

// Fases con un fixture generándose ahora mismo. "Ya hay partidos" + insertMany no es atómico: un doble
// clic lo generaba dos veces. Alcanza en memoria porque el backend corre en una sola instancia.
const enCurso = new Set();

/** crearFixture, si la fase todavía no tiene partidos. */
export async function crearFixtureUnaVez(datos) {
  const id = String(datos.fase._id);
  if (enCurso.has(id)) throw errorCon(409, 'Ya se está generando el fixture de esta fase. Esperá unos segundos.');
  enCurso.add(id);
  try {
    if (await Partido.exists({ fase: id })) {
      throw errorCon(400, 'Ya existen partidos en esta fase. Por favor, elimínalos manualmente antes de volver a generar el fixture para evitar duplicados.');
    }
    return await crearFixture(datos);
  } finally {
    enCurso.delete(id);
  }
}

export const participacionesParaFixture = (faseId, session = null) =>
  ParticipacionFase.find({ fase: faseId, baja: null })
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

  const guardados = await guardarPartidos(partidos, { uid, session });
  // El desempate de la gran final se juega sólo en un caso: no se cuenta.
  return guardados.filter((p) => !p.condicional).length;
}

/** Inserta los partidos con sus dos EquipoPartido. */
export async function guardarPartidos(partidos, { uid, session = null }) {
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
  return guardados;
}
