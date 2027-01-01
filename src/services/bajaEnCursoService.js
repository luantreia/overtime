// services/bajaEnCursoService.js
//
// Un equipo se baja con el torneo empezado. Lo decide la organización y se aplica la regla del torneo:
// lo que falta se da por perdido, o no cuenta ninguno de sus partidos. Los resultados y las
// estadísticas de jugadores no se borran: un partido dado por perdido queda cancelado, así que no suma
// a nadie, y sólo la tabla le da la victoria al rival. Se puede deshacer mientras la tabla esté abierta.
import Fase from '../models/Competencia/Fase.js';
import '../models/Competencia/Temporada.js';
import '../models/Competencia/Competencia.js';
import Equipo from '../models/Equipo/Equipo.js';
import ParticipacionFase from '../models/Equipo/ParticipacionFase.js';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import Partido from '../models/Partido/Partido.js';
import { OPCIONES, ReglasError, REGLAS_POR_DEFECTO } from '../utils/movimientosDivision.js';
import { enFila } from './avanceLlaveService.js';
import { recalcularFase } from './participacionFaseService.js';
import { adminsDelEquipo, avisarSinBloquear, crear } from './notificacionService.js';

const PENDIENTES = ['programado', 'suspendido'];

async function situacion(faseId, equipoId) {
  const fase = await Fase.findById(faseId).select('nombre tipo estado temporada configuracion.movimientos')
    .populate({ path: 'temporada', select: 'nombre competencia', populate: { path: 'competencia', select: 'nombre' } }).lean();
  if (!fase) throw new ReglasError(404, 'No encontramos ese torneo.');
  if (!['liga', 'grupo'].includes(fase.tipo)) throw new ReglasError(400, 'Sólo se puede en un torneo con tabla.');
  const inscripcion = await ParticipacionTemporada.findOne({ temporada: fase.temporada?._id, equipo: equipoId }).lean();
  const fila = inscripcion && await ParticipacionFase.findOne({ fase: faseId, participacionTemporada: inscripcion._id }).lean();
  if (!fila) throw new ReglasError(404, 'Ese equipo no juega este torneo.');
  const partidos = await Partido.find({ fase: faseId, $or: [{ equipoLocal: equipoId }, { equipoVisitante: equipoId }] });
  return { fase, inscripcion, fila, partidos };
}

const resumen = ({ fase, partidos }) => {
  const jugados = partidos.filter((p) => p.estado === 'finalizado').length;
  const faltan = partidos.filter((p) => PENDIENTES.includes(p.estado) || (p.estado === 'cancelado' && p.baja)).length;
  return {
    regla: fase.configuracion?.movimientos?.bajaEnCurso ?? REGLAS_POR_DEFECTO.bajaEnCurso,
    jugados, faltan,
    // Con la mitad jugada, lo que falta se da por perdido; con menos, no cuenta ninguno.
    jugoLaMitad: jugados > 0 && jugados >= faltan,
  };
};

/** Qué pasaría si se baja. No escribe nada. */
export async function verBaja({ faseId, equipoId }) {
  return resumen(await situacion(faseId, equipoId));
}

const exigirAbierta = (fase, mensaje) => {
  if (fase.estado === 'finalizada') throw new ReglasError(409, mensaje, 'TABLA_CERRADA');
};

/** Avisa a los rivales y al propio equipo. */
function avisar({ fase, equipoId, rivales, titulo, aRivales, alEquipo, uid }) {
  avisarSinBloquear(async () => {
    const liga = fase.temporada.competencia?.nombre ?? 'la liga';
    const { nombre } = (await Equipo.findById(equipoId).select('nombre').lean()) ?? {};
    const enviar = async (destino, mensaje) => crear(await adminsDelEquipo(destino), {
      tipo: 'equipo-no-participa', titulo: titulo(nombre ?? 'Un equipo', liga).slice(0, 160), mensaje,
      link: '/dashboard', app: 'dt', entidad: 'equipo', entidadId: equipoId, excluir: [uid],
    });
    for (const rival of rivales) await enviar(rival, aRivales);
    await enviar(equipoId, alEquipo);
  });
}
const rivalesDe = (partidos, equipoId) => [...new Set(partidos
  .map((p) => String((String(p.equipoLocal) === String(equipoId) ? p.equipoVisitante : p.equipoLocal) ?? '')).filter(Boolean))];

/** @param {string} [p.regla] para aplicar otra en este caso; si no viene, la del torneo. */
export function bajarEquipo({ faseId, equipoId, regla, uid }) {
  return enFila(String(faseId), async () => {
    const s = await situacion(faseId, equipoId);
    const { fase, inscripcion, fila, partidos } = s;
    exigirAbierta(fase, 'La tabla ya está cerrada. Marcá que el equipo no sigue en «Ascensos y descensos».');
    if (fila.baja) throw new ReglasError(409, 'El equipo ya se bajó de este torneo.', 'YA_SE_BAJO');
    if (partidos.some((p) => p.estado === 'en_juego')) throw new ReglasError(409, 'El equipo está jugando un partido ahora. Esperá a que termine.', 'EN_JUEGO');
    if (regla !== undefined && !OPCIONES.bajaEnCurso.includes(regla)) throw new ReglasError(400, 'La opción elegida no es válida.');
    const datos = resumen(s);
    const elegida = regla ?? datos.regla;
    const efecto = elegida === 'pierde_lo_que_falta' || (elegida === 'segun_lo_jugado' && datos.jugoLaMitad) ? 'perdido' : 'anulado';

    // La fila y la inscripción cambian al final: si algo falla en el medio, repetirlo lo completa.
    // Los que se cancelan se guardan de a uno para que corran sus avisos (árbitros).
    for (const p of partidos.filter((x) => PENDIENTES.includes(x.estado))) {
      p.baja = { equipo: equipoId, efecto, estadoAntes: p.estado };
      p.estado = 'cancelado';
      await p.save();
    }
    if (efecto === 'anulado') {
      await Partido.updateMany({ _id: { $in: partidos.filter((p) => p.estado === 'finalizado').map((p) => p._id) } },
        { $set: { baja: { equipo: equipoId, efecto, estadoAntes: 'finalizado' } } });
    }
    await ParticipacionFase.updateOne({ _id: fila._id }, { $set: { baja: { efecto, por: uid, en: new Date() } } });
    await ParticipacionTemporada.updateOne({ _id: inscripcion._id }, { $set: { estado: 'baja' } });
    await recalcularFase(faseId);

    const perdido = efecto === 'perdido';
    avisar({
      fase, equipoId, uid, rivales: rivalesDe(partidos, equipoId),
      titulo: (nombre, liga) => `${nombre} se bajó de ${liga}`,
      aRivales: perdido ? `${fase.nombre}: los partidos que le faltaban se los gana el rival.` : `${fase.nombre}: sus partidos no cuentan para la tabla, ni los que ya se jugaron.`,
      alEquipo: `La organización los dio de baja de ${fase.nombre}. ${perdido ? 'Los partidos que faltaban se dan por perdidos.' : 'Sus partidos no cuentan para la tabla.'}`,
    });
    return { efecto, partidos: perdido ? datos.faltan : datos.faltan + datos.jugados };
  });
}

/** Vuelve todo a como estaba antes de la baja. */
export function deshacerBaja({ faseId, equipoId, uid }) {
  return enFila(String(faseId), async () => {
    const { fase, inscripcion, fila, partidos } = await situacion(faseId, equipoId);
    exigirAbierta(fase, 'La tabla ya está cerrada. Reabrila para deshacer la baja.');
    if (!fila.baja) throw new ReglasError(409, 'El equipo no se bajó de este torneo.', 'NO_SE_BAJO');
    const suyos = partidos.filter((p) => String(p.baja?.equipo ?? '') === String(equipoId));
    for (const p of suyos) {
      // Si la organización ya lo cambió a mano, ese estado queda.
      if (p.estado === 'cancelado') p.estado = p.baja.estadoAntes;
      p.baja = null;
      await p.save();
    }
    await ParticipacionFase.updateOne({ _id: fila._id }, { $set: { baja: null } });
    await ParticipacionTemporada.updateOne({ _id: inscripcion._id }, { $set: { estado: 'activo' } });
    await recalcularFase(faseId);
    avisar({
      fase, equipoId, uid, rivales: rivalesDe(suyos, equipoId),
      titulo: (nombre, liga) => `${nombre} sigue en ${liga}`,
      aRivales: `${fase.nombre}: sus partidos vuelven a estar como antes.`,
      alEquipo: `La organización deshizo la baja de ${fase.nombre}.`,
    });
    return { partidos: suyos.length };
  });
}
