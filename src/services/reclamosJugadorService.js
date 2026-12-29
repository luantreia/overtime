// services/reclamosJugadorService.js
//
// Avisos y escalado de los reclamos de fichas de jugador. Las reglas están en utils/reclamosJugador.js.

import mongoose from 'mongoose';
import SolicitudEdicion from '../models/SolicitudEdicion.js';
import Jugador from '../models/Jugador/Jugador.js';
import Usuario from '../models/Usuario.js';
import logger from '../utils/logger.js';
import { crear as crearAviso, avisarSinBloquear } from './notificacionService.js';
import { obtenerAdminsParaSolicitud } from './obtenerAdminsParaSolicitud.js';
import { enviarMailReclamoResuelto } from './mailService.js';
import { appParaSolicitud, textoFichaReclamada, textoReclamoNuevo, textoReclamoEscalado, textoReclamoEnRevision } from '../utils/avisosPuros.js';
import { TIPOS_RECLAMO, DIAS_RESPUESTA, respondenPrimero, tieneOtroDuenio } from '../utils/reclamosJugador.js';

const fichaDe = (solicitud) =>
  Jugador.findById(solicitud.entidad).select('nombre userId').lean();

const base = (solicitud) => ({
  link: '/notificaciones',
  app: appParaSolicitud(solicitud.tipo),
  entidad: 'solicitud',
  entidadId: solicitud._id,
});

/**
 * Una ficha libre pasa en el momento a quien la reclama, sin que nadie apruebe. Hace falta email
 * confirmado, no tener otra ficha y que no haya un reclamo anterior de la misma persona ya resuelto
 * (si se la rechazaron o se la sacaron, la decide alguien).
 *
 * @param {{uid: string, jugadorId: any, solicitudId?: any}} datos `solicitudId`: el pedido pendiente que se completa
 * @returns {Promise<{_id: string, nombre: string}|null>} la ficha, o null si no corresponde (nada cambió)
 */
export async function vincularFichaLibre({ uid, jugadorId, solicitudId = null }) {
  const session = await mongoose.startSession();
  let ficha = null;
  let idSolicitud = solicitudId;
  try {
    await session.withTransaction(async () => {
      ficha = null; // withTransaction puede repetir el bloque
      // Escribir en la cuenta hace que dos reclamos simultáneos de la misma persona choquen: sin esto
      // podría quedarse con dos fichas. Va por el driver porque la marca no es parte del modelo.
      const cuenta = await Usuario.collection.updateOne(
        { _id: String(uid), emailVerificado: true },
        { $set: { reclamoFichaEn: new mongoose.Types.ObjectId() } },
        { session },
      );
      if (!cuenta.matchedCount) return;
      if (await Jugador.exists({ userId: uid }).session(session)) return;
      const yaResuelto = await SolicitudEdicion.exists({
        tipo: 'jugador-claim', entidad: jugadorId, creadoPor: uid, estado: { $in: ['aceptado', 'rechazado'] },
      }).session(session);
      if (yaResuelto) return;

      // El pedido se cierra antes que la ficha: si justo lo resolvieron o cancelaron, no se toca nada.
      const cierre = { estado: 'aceptado', fechaAceptacion: new Date() };
      if (solicitudId) {
        const r = await SolicitudEdicion.updateOne(
          { _id: solicitudId, estado: 'pendiente', fechaAceptacion: null }, { $set: cierre }, { session },
        );
        if (!r.modifiedCount) return;
      }
      const libre = await Jugador.findOneAndUpdate(
        { _id: jugadorId, userId: null, perfilReclamado: { $ne: true } },
        { $set: { userId: String(uid), perfilReclamado: true }, $addToSet: { administradores: String(uid) } },
        { new: true, session },
      ).lean();
      if (!libre) {
        if (solicitudId) {
          await SolicitudEdicion.updateOne({ _id: solicitudId }, { $set: { estado: 'pendiente' }, $unset: { fechaAceptacion: 1 } }, { session });
        }
        return;
      }
      if (!solicitudId) {
        const [creada] = await SolicitudEdicion.create([{
          tipo: 'jugador-claim', entidad: jugadorId, creadoPor: uid, ...cierre,
          datosPropuestos: { jugadorId: String(jugadorId), userId: uid, automatico: true },
        }], { session });
        idSolicitud = creada._id;
      }
      ficha = libre;
    });
  } finally {
    await session.endSession();
  }
  if (!ficha) return null;

  const gestores = respondenPrimero('jugador-claim', { ...ficha, userId: null }, uid);
  avisarSinBloquear(async () => {
    const persona = await Usuario.findById(uid).select('nombre').lean();
    await crearAviso(gestores, {
      tipo: 'solicitud-resuelta',
      ...textoFichaReclamada({ jugador: ficha.nombre, persona: persona?.nombre }),
      ...base({ _id: idSolicitud, tipo: 'jugador-claim' }),
    });
  });
  return { _id: String(ficha._id), nombre: ficha.nombre };
}

/** Al confirmar el email, el pedido que esperaba eso se completa solo. Nunca lanza. */
export async function completarReclamoPendiente(uid) {
  try {
    const pendiente = await SolicitudEdicion.findOne({ tipo: 'jugador-claim', creadoPor: uid, estado: 'pendiente' })
      .select('entidad').lean();
    if (!pendiente) return null;
    return await vincularFichaLibre({ uid, jugadorId: pendiente.entidad, solicitudId: pendiente._id });
  } catch (error) {
    logger.error('No se pudo completar el reclamo al confirmar el email', { error: error.message });
    return null;
  }
}

/** En qué está el reclamo de esta persona: su ficha, o el pedido que espera respuesta. */
export async function estadoReclamo(uid) {
  const [cuenta, ficha, pedido] = await Promise.all([
    Usuario.findById(uid).select('emailVerificado').lean(),
    Jugador.findOne({ userId: uid }).select('nombre').lean(),
    SolicitudEdicion.findOne({ tipo: 'jugador-claim', creadoPor: uid, estado: 'pendiente' }).select('entidad creadoPor').lean(),
  ]);
  const emailVerificado = Boolean(cuenta?.emailVerificado);
  let pendiente = null;
  if (pedido) {
    const [j, yaResuelto] = await Promise.all([
      Jugador.findById(pedido.entidad).select('nombre userId perfilReclamado').lean(),
      SolicitudEdicion.exists({
        tipo: 'jugador-claim', entidad: pedido.entidad, creadoPor: uid, estado: { $in: ['aceptado', 'rechazado'] },
      }),
    ]);
    const libre = Boolean(j) && !j.userId && !j.perfilReclamado;
    pendiente = {
      jugadorId: String(pedido.entidad),
      nombre: j?.nombre ?? 'Jugador',
      faltaConfirmarEmail: libre && !emailVerificado && !yaResuelto,
    };
  }
  return { ficha: ficha ? { _id: String(ficha._id), nombre: ficha.nombre } : null, pendiente };
}

/** Mail con la decisión a quien reclamó. En segundo plano. */
export function mandarMailReclamoResuelto({ creadoPor, entidad, estado, motivoRechazo }) {
  avisarSinBloquear(async () => {
    const [persona, ficha] = await Promise.all([
      Usuario.findById(creadoPor).select('nombre email').lean(),
      Jugador.findById(entidad).select('nombre').lean(),
    ]);
    if (!persona?.email) return;
    await enviarMailReclamoResuelto({
      to: persona.email, nombre: persona.nombre, jugador: ficha?.nombre ?? 'tu jugador',
      aceptado: estado === 'aceptado', motivo: motivoRechazo,
    });
  });
}

/** Avisa a quien tiene que responder. En segundo plano. */
export function avisarReclamoNuevo(solicitud) {
  avisarSinBloquear(async () => {
    const [{ all }, ficha] = await Promise.all([
      obtenerAdminsParaSolicitud(solicitud.tipo, solicitud.entidad, solicitud.datosPropuestos, solicitud),
      fichaDe(solicitud),
    ]);
    await crearAviso(all, {
      tipo: 'solicitud-pendiente',
      ...textoReclamoNuevo({
        tipo: solicitud.tipo,
        jugador: ficha?.nombre,
        disputa: tieneOtroDuenio(ficha, solicitud.creadoPor),
        dias: DIAS_RESPUESTA,
      }),
      ...base(solicitud),
      excluir: [solicitud.creadoPor],
    });
  });
}

function avisarEscalado(solicitud, excluir = []) {
  avisarSinBloquear(async () => {
    const [admins, ficha] = await Promise.all([
      Usuario.find({ rol: 'admin' }).select('_id').lean(),
      fichaDe(solicitud),
    ]);
    const datos = { jugador: ficha?.nombre, motivo: solicitud.escaladaPor };
    await Promise.all([
      crearAviso(admins.map((a) => a._id), {
        tipo: 'solicitud-pendiente', ...textoReclamoEscalado(datos), ...base(solicitud), excluir,
      }),
      crearAviso([solicitud.creadoPor], {
        tipo: 'solicitud-pendiente', ...textoReclamoEnRevision(datos), ...base(solicitud),
      }),
    ]);
  });
}

/**
 * El dueño no está de acuerdo: la disputa no se cierra, pasa a los admins de Overtime.
 * Devuelve null si ya había respondido o si alguien la resolvió en el medio.
 */
export async function escalarPorDesacuerdo(solicitud, respuesta, uid) {
  const escalada = await SolicitudEdicion.findOneAndUpdate(
    { _id: solicitud._id, estado: 'pendiente', fechaAceptacion: null, escaladaPor: { $ne: 'desacuerdo' } },
    { $set: { escaladaEn: new Date(), escaladaPor: 'desacuerdo', respuestaDuenio: respuesta } },
    { new: true },
  );
  if (escalada) avisarEscalado(escalada, [uid]);
  return escalada;
}

/** Pasa a los admins de Overtime lo que nadie respondió a tiempo. Corre cada hora. Nunca lanza. */
export async function escalarSinRespuesta(ahora = new Date()) {
  const limite = new Date(ahora.getTime() - DIAS_RESPUESTA * 24 * 60 * 60 * 1000);
  const filtro = {
    tipo: { $in: TIPOS_RECLAMO }, estado: 'pendiente', escaladaEn: null, createdAt: { $lte: limite },
  };
  let cuantas = 0;
  try {
    for (const { _id } of await SolicitudEdicion.find(filtro).select('_id').lean()) {
      const escalada = await SolicitudEdicion.findOneAndUpdate(
        { ...filtro, _id },
        { $set: { escaladaEn: ahora, escaladaPor: 'sin_respuesta' } },
        { new: true },
      );
      if (!escalada) continue;
      cuantas += 1;
      avisarEscalado(escalada);
    }
  } catch (error) {
    logger.error('No se pudieron escalar los reclamos sin respuesta', { error: error.message });
  }
  return cuantas;
}

/** Ids de los reclamos que todavía están en manos de la comunidad: no van a la bandeja de Overtime. */
export async function reclamosEnManosDeLaComunidad(uid) {
  const pendientes = await SolicitudEdicion.find({
    tipo: { $in: TIPOS_RECLAMO }, estado: 'pendiente', escaladaEn: null,
  }).select('tipo entidad datosPropuestos creadoPor escaladaEn').lean();
  const ids = [];
  for (const s of pendientes) {
    const { all, grupos } = await obtenerAdminsParaSolicitud(s.tipo, s.entidad, s.datosPropuestos ?? {}, s);
    if (!grupos.global && !all.includes(String(uid))) ids.push(s._id);
  }
  return ids;
}
