// services/campeonService.js
//
// El campeón de la temporada sale solo: del que gana la final o, si es una liga sin playoffs, del
// primero de la tabla al cerrarla. Lo que la organización puso a mano se respeta.
import mongoose from 'mongoose';
import Competencia from '../models/Competencia/Competencia.js';
import Temporada from '../models/Competencia/Temporada.js';
import Fase from '../models/Competencia/Fase.js';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import '../models/Equipo/Equipo.js';

/** Con el primer partido jugado, la temporada y su competencia dejan de figurar como próximas. */
export async function empezarTemporada(temporadaId) {
  const temporada = await Temporada.findOneAndUpdate({ _id: temporadaId, estado: 'en_creacion' }, { $set: { estado: 'en_curso' } }).select('competencia').lean();
  if (!temporada) return;
  await Competencia.updateOne({ _id: temporada.competencia, estado: { $in: ['en_creacion', 'programada'] } }, { $set: { estado: 'en_curso' } });
}

/**
 * ¿El que gana esta llave es el campeón? No, si es la copa de consuelo o si lleva a otra fase. Con
 * dos copas del mismo nivel no hay un campeón único: lo elige la organización.
 */
async function daElTitulo(fase) {
  if (fase?.tipo !== 'playoff' || fase.configuracion?.progresion?.destinoGanadores) return false;
  const fases = await Fase.find({ temporada: fase.temporada }).select('tipo configuracion.progresion').lean();
  const consuelo = new Set(fases.map((f) => String(f.configuracion?.progresion?.destinoPerdedores ?? '')));
  const copas = fases.filter((f) => f.tipo === 'playoff' && !consuelo.has(String(f._id)) && !f.configuracion?.progresion?.destinoGanadores);
  return copas.length === 1 && String(copas[0]._id) === String(fase._id);
}

/**
 * Terminó la final. `otro` es el que la perdió: si figuraba como campeón, se corrigió el resultado.
 * Sin `campeon`, todavía falta el desempate.
 */
export async function coronarPorLlave(fase, campeon, otro) {
  if (!await daElTitulo(fase)) return;
  const ganador = campeon ? { $in: [null, otro] } : otro;
  await Temporada.updateOne({ _id: fase.temporada, ganador }, { $set: { ganador: campeon ?? null } });
}

const esLigaSola = async (fase) => fase.tipo === 'liga' && await Fase.countDocuments({ temporada: fase.temporada }) === 1;
const equipoDe = async (fila) => {
  const id = fila?.participacionTemporada?._id ?? fila?.participacionTemporada;
  return (await ParticipacionTemporada.findById(id).select('equipo').lean())?.equipo ?? null;
};

/**
 * Se cerró una liga sin playoffs. `sigueEmpatado(a, b)` avisa que ningún criterio los separa.
 * @returns {Promise<string|null>} el nombre del campeón, si lo hay
 */
export async function coronarPorTabla(fase, tabla, sigueEmpatado) {
  const [primero, segundo] = tabla;
  if (!primero?.partidosJugados || tabla.some((f) => f.division) || !await esLigaSola(fase)) return null;
  if (segundo && sigueEmpatado(primero, segundo)) return null;
  const equipo = await equipoDe(primero);
  const { modifiedCount } = await Temporada.updateOne({ _id: fase.temporada, ganador: null }, { $set: { ganador: equipo } });
  return modifiedCount ? (await mongoose.model('Equipo').findById(equipo).select('nombre').lean())?.nombre ?? null : null;
}

/** Se reabrió la liga para corregir: el título que dio la tabla se vuelve a decidir al cerrarla. */
export async function descoronarPorTabla(fase) {
  if (!await esLigaSola(fase)) return;
  const primero = await mongoose.model('ParticipacionFase').findOne({ fase: fase._id, posicion: 1 }).select('participacionTemporada').lean();
  const equipo = primero && await equipoDe(primero);
  if (equipo) await Temporada.updateOne({ _id: fase.temporada, ganador: equipo }, { $set: { ganador: null } });
}
