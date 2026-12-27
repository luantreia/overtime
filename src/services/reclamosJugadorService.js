// services/reclamosJugadorService.js
//
// Avisos y escalado de los reclamos de fichas de jugador. Las reglas están en utils/reclamosJugador.js.

import SolicitudEdicion from '../models/SolicitudEdicion.js';
import Jugador from '../models/Jugador/Jugador.js';
import Usuario from '../models/Usuario.js';
import logger from '../utils/logger.js';
import { crear as crearAviso, avisarSinBloquear } from './notificacionService.js';
import { obtenerAdminsParaSolicitud } from './obtenerAdminsParaSolicitud.js';
import { appParaSolicitud, textoReclamoNuevo, textoReclamoEscalado, textoReclamoEnRevision } from '../utils/avisosPuros.js';
import { TIPOS_RECLAMO, DIAS_RESPUESTA, tieneOtroDuenio } from '../utils/reclamosJugador.js';

const fichaDe = (solicitud) =>
  Jugador.findById(solicitud.entidad).select('nombre userId').lean();

const base = (solicitud) => ({
  link: '/notificaciones',
  app: appParaSolicitud(solicitud.tipo),
  entidad: 'solicitud',
  entidadId: solicitud._id,
});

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
