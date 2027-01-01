// services/proteccionCompetencias.js
//
// Una competencia con partidos, ranking o equipos no se borra ni cambia de modalidad: los partidos y
// las tablas quedarían apuntando a algo que ya no existe o que dice ser otra cosa. Lo vacío sí se
// borra, con todo lo que le cuelga.
import mongoose from 'mongoose';
import Anfitriona from '../models/Competencia/Anfitriona.js';
import Competencia from '../models/Competencia/Competencia.js';
import Fase from '../models/Competencia/Fase.js';
import Temporada from '../models/Competencia/Temporada.js';
import EquipoCompetencia from '../models/Equipo/EquipoCompetencia.js';
import ParticipacionFase from '../models/Equipo/ParticipacionFase.js';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import PlayerRating from '../models/Jugador/PlayerRating.js';
import RatingPeriodo from '../models/Jugador/RatingPeriodo.js';
import Partido from '../models/Partido/Partido.js';
import { periodoDeFecha } from '../utils/periodoRanked.js';
import { CertamenError, borrarCertamenVacio, borrarEdicionVacia, exigirCategoriaLibre, exigirMismoTipo } from './certamenService.js';

const conJuegos = { matchesPlayed: { $gt: 0 } };
const inscriptos = { estado: { $ne: 'baja' } };

/** Qué tiene cargado, dicho para la persona ('partidos', 'ranking', 'equipos inscriptos'), o null. */
export async function queTieneCompetencia(competenciaId, session = null) {
  const temporadas = await Temporada.find({ competencia: competenciaId }).session(session).distinct('_id');
  if (await Partido.exists({ $or: [{ competencia: competenciaId }, { temporada: { $in: temporadas } }] }).session(session)) return 'partidos';
  if (await RatingPeriodo.exists({ competenciaId, ...conJuegos }).session(session)
    || await PlayerRating.exists({ competenciaId, ...conJuegos }).session(session)) return 'ranking';
  if (await ParticipacionTemporada.exists({ temporada: { $in: temporadas }, ...inscriptos }).session(session)
    || await EquipoCompetencia.exists({ competencia: competenciaId }).session(session)) return 'equipos inscriptos';
  return null;
}

const tieneTabla = (temporadaId, session = null) => PlayerRating.exists({ temporadaId, ...conJuegos }).session(session);

async function queTieneTemporada(temporadaId, session) {
  const fases = await Fase.find({ temporada: temporadaId }).session(session).distinct('_id');
  const suyos = [{ temporada: temporadaId }, { fase: { $in: fases } }, { 'rankedMeta.temporadaId': temporadaId }];
  if (await Partido.exists({ $or: suyos }).session(session)) return 'partidos';
  if (await tieneTabla(temporadaId, session)) return 'ranking';
  if (await ParticipacionTemporada.exists({ temporada: temporadaId, ...inscriptos }).session(session)) return 'equipos inscriptos';
  return null;
}

async function queTieneFase(faseId, session) {
  if (await Partido.exists({ fase: faseId }).session(session)) return 'partidos';
  // Hay tablas cargadas a mano, sin sus partidos.
  const conTabla = { fase: faseId, $or: [{ partidosJugados: { $gt: 0 } }, { posicion: { $ne: null } }] };
  return (await ParticipacionFase.exists(conTabla).session(session)) ? 'posiciones cargadas' : null;
}

const exigirVacia = (cual, tiene) => {
  if (tiene) throw new CertamenError(409, `No se puede borrar ${cual}: tiene ${tiene}.`);
};

async function enTransaccion(hacer) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(() => hacer(session));
  } finally {
    await session.endSession();
  }
}

async function quitarFase(faseId, session) {
  await ParticipacionFase.deleteMany({ fase: faseId }, { session });
  await Fase.deleteOne({ _id: faseId }, { session });
}

async function quitarTemporada({ _id, edicion }, session) {
  for (const fase of await Fase.find({ temporada: _id }).session(session).distinct('_id')) await quitarFase(fase, session);
  await ParticipacionTemporada.deleteMany({ temporada: _id }, { session });
  await Anfitriona.updateMany({ temporada: _id, vigente: true }, { $set: { estado: 'terminada', vigente: false, terminadaEn: new Date() } }, { session });
  await Temporada.deleteOne({ _id }, { session });
  if (edicion) await borrarEdicionVacia(edicion, session);
}

export const borrarFase = (faseId) => enTransaccion(async (session) => {
  exigirVacia('esta fase', await queTieneFase(faseId, session));
  await quitarFase(faseId, session);
});

export const borrarTemporada = (temporada) => enTransaccion(async (session) => {
  exigirVacia('esta temporada', await queTieneTemporada(temporada._id, session));
  await quitarTemporada(temporada, session);
});

export const borrarCompetencia = (competenciaId) => enTransaccion(async (session) => {
  exigirVacia('esta competencia', await queTieneCompetencia(competenciaId, session));
  for (const t of await Temporada.find({ competencia: competenciaId }).select('edicion').session(session).lean()) {
    exigirVacia('esta competencia', await queTieneTemporada(t._id, session));
    await quitarTemporada(t, session);
  }
  const borrada = await Competencia.findOneAndDelete({ _id: competenciaId }, { session }).select('certamen').lean();
  if (borrada?.certamen) await borrarCertamenVacio(borrada.certamen, session);
});

/** `cambios`: el documento con lo nuevo puesto y sin guardar. Puede venir sin todos sus campos. */
export async function exigirCambioPermitido(cambios) {
  const actual = await Competencia.findById(cambios._id).select('certamen modalidad categoria rankedEnabled').lean();
  const nuevo = (campo) => (cambios.isModified(campo) ? cambios[campo] : actual[campo]);
  const modalidad = nuevo('modalidad');
  const categoria = nuevo('categoria');
  const rankedEnabled = Boolean(nuevo('rankedEnabled'));
  const otraCategoria = modalidad !== actual.modalidad || categoria !== actual.categoria;
  const otroRanking = rankedEnabled !== Boolean(actual.rankedEnabled);
  if (!otraCategoria && !otroRanking) return;

  const tiene = await queTieneCompetencia(actual._id);
  if (tiene) {
    throw new CertamenError(409, `Ya tiene ${tiene}: no se le puede cambiar la modalidad, la categoría ni el ranking. Creá otra competencia.`);
  }
  if (!actual.certamen) return;
  if (otraCategoria) await exigirCategoriaLibre({ certamenId: actual.certamen, modalidad, categoria, menos: actual._id });
  if (otroRanking) await exigirMismoTipo({ certamenId: actual.certamen, rankedEnabled, menos: actual._id });
}

/** El nombre ubica a la temporada en su edición: dos iguales en la misma competencia se confunden. */
export async function exigirNombreLibre({ competencia, nombre, menos = null }) {
  const repetida = await Temporada.exists({ competencia, nombre: String(nombre).trim(), _id: { $ne: menos } })
    .collation({ locale: 'es', strength: 2 });
  if (repetida) throw new CertamenError(409, `Esta competencia ya tiene una temporada "${String(nombre).trim()}".`);
}

/** `inicioAnterior`: la fecha de inicio antes de aplicar los cambios. */
export async function exigirTemporadaEditable(temporada, inicioAnterior) {
  if (temporada.isModified('nombre')) {
    await exigirNombreLibre({ competencia: temporada.competencia, nombre: temporada.nombre, menos: temporada._id });
  }
  // La fecha de inicio dice a qué cuarto corresponde la tabla de una LoD anterior a 2027.
  const otroCuarto = periodoDeFecha(inicioAnterior) !== periodoDeFecha(temporada.fechaInicio);
  if ((otroCuarto || temporada.isModified('competencia')) && await tieneTabla(temporada._id)) {
    throw new CertamenError(409, 'Esta temporada tiene un ranking cerrado: no se puede pasar a otra parte del año ni a otra competencia.');
  }
}
