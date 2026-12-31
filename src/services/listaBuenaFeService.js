// services/listaBuenaFeService.js
//
// Lista de buena fe: los jugadores de un equipo anotados en una temporada, siempre de a muchos.
//   - Quien organiza los anota en el momento y el equipo recibe un solo aviso.
//   - Quien administra el equipo manda la lista completa y la organización la aprueba de una vez.
//     Volver a mandarla mientras espera reemplaza la anterior: nunca hay dos para revisar.
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import JugadorEquipo from '../models/Jugador/JugadorEquipo.js';
import JugadorTemporada from '../models/Jugador/JugadorTemporada.js';
import JugadorCompetencia from '../models/Jugador/JugadorCompetencia.js';
import SolicitudEdicion from '../models/SolicitudEdicion.js';
import '../models/Jugador/Jugador.js';
import '../models/Equipo/Equipo.js';
import '../models/Competencia/Temporada.js';
import '../models/Competencia/Competencia.js';
import { hasTeamPermission } from './teamPermissionService.js';
import { hasCompetenciaPermission } from './competenciaPermissionService.js';
import { jugadorElegiblePorCategoria } from './categoriaElegibilidadService.js';
import { adminsDeLaOrganizacion, adminsDelEquipo, avisarSinBloquear, crear as crearAviso } from './notificacionService.js';

const TIPO = 'jugador-temporada-crear';

export class ListaError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const cuantos = (n) => `${n} ${n === 1 ? 'jugador' : 'jugadores'}`;
const enQue = (pt) => `${pt.temporada.competencia.nombre ?? 'la liga'} ${pt.temporada.nombre ?? ''}`.trim();

async function buscarParticipacion(id, session = null) {
  const pt = await ParticipacionTemporada.findById(id).session(session)
    .populate('equipo', 'nombre')
    .populate({ path: 'temporada', select: 'nombre estado competencia', populate: { path: 'competencia', select: 'nombre categoria organizacion creadoPor administradores' } })
    .lean();
  if (!pt?.equipo || !pt.temporada?.competencia) throw new ListaError(404, 'No encontramos esa inscripción.');
  return pt;
}

/** Los contratos pedidos que falta anotar. Corta si alguno es de otro equipo o no puede jugar esa categoría. */
async function porAnotar(pt, contratoIds, session = null) {
  const ids = [...new Set(contratoIds.map(String))];
  const contratos = await JugadorEquipo.find({ _id: { $in: ids }, equipo: pt.equipo._id }).session(session)
    .populate('jugador', 'nombre genero').lean();
  if (contratos.length !== ids.length || contratos.some((c) => !c.jugador)) {
    throw new ListaError(400, 'Alguno de los jugadores ya no está en el equipo. Volvé a abrir la lista.');
  }
  const { categoria } = pt.temporada.competencia;
  const fuera = contratos.filter((c) => c.rol !== 'entrenador' && !jugadorElegiblePorCategoria(categoria, c.jugador.genero));
  if (fuera.length) throw new ListaError(400, `No pueden jugar en la categoría ${categoria}: ${fuera.map((c) => c.jugador.nombre).join(', ')}.`);

  const anotados = await JugadorTemporada.find({ participacionTemporada: pt._id }).session(session).select('jugadorEquipo jugador').lean();
  const ya = new Set(anotados.flatMap((a) => [String(a.jugadorEquipo), String(a.jugador)]));
  return contratos.filter((c) => !ya.has(String(c._id)) && !ya.has(String(c.jugador._id)));
}

async function anotar(pt, contratos, uid, session = null) {
  if (!contratos.length) return;
  const competencia = pt.temporada.competencia._id;
  await JugadorCompetencia.bulkWrite(contratos.map(({ jugador }) => ({
    updateOne: { filter: { jugador: jugador._id, competencia }, update: { $setOnInsert: { jugador: jugador._id, competencia, creadoPor: uid } }, upsert: true },
  })), { session });
  await JugadorTemporada.insertMany(contratos.map((c) => ({
    jugadorEquipo: c._id, jugador: c.jugador._id, participacionTemporada: pt._id, estado: 'aceptado', rol: c.rol ?? 'jugador', creadoPor: uid,
  })), { session });
  // Los pedidos de a uno por estos mismos jugadores ya no tienen nada que resolver.
  await SolicitudEdicion.updateMany({
    tipo: TIPO, estado: 'pendiente', 'datosPropuestos.participacionTemporadaId': String(pt._id), 'datosPropuestos.jugadorEquipoId': { $in: contratos.map((c) => String(c._id)) },
  }, CERRADA(uid), { session });
}

const CERRADA = (uid) => ({ $set: { estado: 'aceptado', fechaAceptacion: new Date() }, $addToSet: { aceptadoPor: uid } });

const filtroPendiente = (participacionId) => ({
  tipo: TIPO, estado: 'pendiente', 'datosPropuestos.participacionTemporadaId': String(participacionId), 'datosPropuestos.jugadorEquipoIds': { $exists: true },
});

/** @returns {Promise<{ cantidad: number, pendiente: boolean }>} */
export async function mandarLista({ participacionId, contratoIds, uid, rol }) {
  const pt = await buscarParticipacion(participacionId);
  const { competencia } = pt.temporada;
  const [organiza, delEquipo] = await Promise.all([
    hasCompetenciaPermission({ competenciaId: String(competencia._id), usuarioId: uid, rolGlobal: rol, permission: 'teams.manage' }),
    hasTeamPermission({ equipoId: String(pt.equipo._id), usuarioId: uid, rolGlobal: rol, permission: 'members.manage' }),
  ]);
  if (!organiza && !delEquipo) throw new ListaError(403, 'No tenés permisos sobre este equipo o competencia.');
  if (!Array.isArray(contratoIds) || !contratoIds.length || contratoIds.length > 200) throw new ListaError(400, 'Elegí al menos un jugador.');
  if (pt.estado !== 'activo') throw new ListaError(409, 'El equipo ya no está en esa temporada.');
  if (!organiza && pt.temporada.estado === 'finalizada') throw new ListaError(409, 'Esa temporada ya terminó.');

  const contratos = await porAnotar(pt, contratoIds);
  if (!contratos.length) throw new ListaError(409, 'Esos jugadores ya están en la lista.');

  if (organiza) {
    await anotar(pt, contratos, uid);
    // Si con esto quedaron todos los de la lista que había mandado el equipo, no hay más que aprobar.
    const enEspera = await SolicitudEdicion.findOne(filtroPendiente(pt._id)).select('datosPropuestos').lean();
    if (enEspera && !(await porAnotar(pt, enEspera.datosPropuestos.jugadorEquipoIds).catch(() => [null])).length) {
      await SolicitudEdicion.updateOne({ _id: enEspera._id, estado: 'pendiente' }, CERRADA(uid));
    }
    avisarSinBloquear(async () => crearAviso(await adminsDelEquipo(pt.equipo._id, 'members.manage'), {
      tipo: 'solicitud-resuelta',
      titulo: `Lista de ${enQue(pt)}`.slice(0, 160),
      mensaje: `La organización anotó a ${cuantos(contratos.length)} de ${pt.equipo.nombre}: ${contratos.map((c) => c.jugador.nombre).join(', ')}`.slice(0, 500),
      link: '/equipo', app: 'dt', entidad: 'participacion-temporada', entidadId: pt._id, excluir: [uid],
    }));
    return { cantidad: contratos.length, pendiente: false };
  }

  const datosPropuestos = { participacionTemporadaId: String(pt._id), jugadorEquipoIds: contratos.map((c) => String(c._id)) };
  const solicitud = await SolicitudEdicion.findOneAndUpdate(filtroPendiente(pt._id), { $set: { datosPropuestos, creadoPor: uid } }, { new: true })
    ?? await SolicitudEdicion.create({ tipo: TIPO, datosPropuestos, creadoPor: uid });
  avisarSinBloquear(async () => crearAviso([
    competencia.creadoPor, ...(competencia.administradores ?? []), ...(competencia.organizacion ? await adminsDeLaOrganizacion(competencia.organizacion) : []),
  ], {
    tipo: 'solicitud-pendiente',
    titulo: `${pt.equipo.nombre} mandó su lista`.slice(0, 160),
    mensaje: `Son ${cuantos(contratos.length)} para ${enQue(pt)}. Se aprueban todos juntos.`.slice(0, 500),
    link: '/notificaciones', app: 'organizaciones', entidad: 'solicitud', entidadId: solicitud._id, excluir: [uid],
  }));
  return { cantidad: contratos.length, pendiente: true };
}

/** La organización aprobó la lista que mandó el equipo. Quien ya se anotó mientras esperaba se saltea. */
export async function aplicarLista({ datosPropuestos, uid, session }) {
  const pt = await buscarParticipacion(datosPropuestos.participacionTemporadaId, session);
  if (pt.estado !== 'activo') throw new ListaError(409, 'El equipo ya no está en esa temporada.');
  await anotar(pt, await porAnotar(pt, datosPropuestos.jugadorEquipoIds, session), uid, session);
}

/** Texto del aviso para quien mandó la lista. Null si la solicitud no era una lista. */
export async function avisoDeLista({ tipo, estado, motivoRechazo, datosPropuestos }) {
  if (tipo !== TIPO || !Array.isArray(datosPropuestos?.jugadorEquipoIds)) return null;
  const pt = await buscarParticipacion(datosPropuestos.participacionTemporadaId).catch(() => null);
  if (!pt) return null;
  const aprobada = estado === 'aceptado';
  return {
    titulo: `${aprobada ? 'Aprobaron' : 'Rechazaron'} la lista de ${enQue(pt)}`.slice(0, 160),
    mensaje: (aprobada
      ? `Quedaron anotados ${cuantos(datosPropuestos.jugadorEquipoIds.length)} de ${pt.equipo.nombre}.`
      : `${motivoRechazo ? `Motivo: ${motivoRechazo}. ` : ''}Podés corregirla y mandarla de nuevo.`).slice(0, 500),
    link: '/equipo',
    app: 'dt',
  };
}

/** Temporadas sin terminar del equipo, con el estado de su lista. */
export async function listasDelEquipo({ equipoId, uid, rol }) {
  if (!(await hasTeamPermission({ equipoId: String(equipoId), usuarioId: uid, rolGlobal: rol, permission: 'members.manage' }))) return [];
  const pts = (await ParticipacionTemporada.find({ equipo: equipoId, estado: 'activo' })
    .populate({ path: 'temporada', select: 'nombre estado fechaInicio fechaFin competencia', populate: { path: 'competencia', select: 'nombre categoria' } })
    .lean())
    .filter((pt) => pt.temporada?.competencia && pt.temporada.estado !== 'finalizada'
      && !(pt.temporada.fechaFin && new Date(pt.temporada.fechaFin) < new Date()));
  if (!pts.length) return [];

  const ids = pts.map((pt) => pt._id);
  const [anotados, solicitudes] = await Promise.all([
    JugadorTemporada.aggregate([{ $match: { participacionTemporada: { $in: ids }, estado: 'aceptado' } }, { $group: { _id: '$participacionTemporada', n: { $sum: 1 } } }]),
    SolicitudEdicion.find({ tipo: TIPO, 'datosPropuestos.participacionTemporadaId': { $in: ids.map(String) }, 'datosPropuestos.jugadorEquipoIds': { $exists: true } })
      .sort({ updatedAt: -1 }).select('estado motivoRechazo datosPropuestos').lean(),
  ]);
  const cantidad = new Map(anotados.map((a) => [String(a._id), a.n]));
  return pts
    .sort((a, b) => new Date(a.temporada.fechaInicio ?? 0) - new Date(b.temporada.fechaInicio ?? 0))
    .map((pt) => {
      const ultima = solicitudes.find((s) => s.datosPropuestos.participacionTemporadaId === String(pt._id));
      return {
        _id: pt._id,
        temporada: pt.temporada.nombre,
        competencia: pt.temporada.competencia.nombre,
        anotados: cantidad.get(String(pt._id)) ?? 0,
        pendientes: ultima?.estado === 'pendiente' ? ultima.datosPropuestos.jugadorEquipoIds : [],
        rechazo: ultima?.estado === 'rechazado' ? (ultima.motivoRechazo || 'Sin motivo') : null,
      };
    });
}
