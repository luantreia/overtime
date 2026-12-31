import Convocatoria from '../models/Equipo/Convocatoria.js';
import Partido from '../models/Partido/Partido.js';
import { crear as crearAviso, usuariosDeJugadores } from './notificacionService.js';
import { textoConvocatoriaCambiada } from '../utils/avisosPuros.js';
import { diaEnZona, ZONA_POR_DEFECTO } from '../utils/horarioSemanal.js';

const DOS_HORAS = 2 * 3600 * 1000;
const UN_DIA = 24 * 3600 * 1000;

export const lugarDe = (p) =>
  [p.sede?.nombre ?? p.ubicacion, p.cancha].filter(Boolean).join(' · ');

/** Otro día, o más de dos horas de diferencia: lo que habían contestado ya no vale. */
export const hayQuePreguntarDeNuevo = (antes, ahora) =>
  Math.abs(new Date(ahora) - new Date(antes)) > DOS_HORAS ||
  diaEnZona(new Date(ahora), ZONA_POR_DEFECTO) !== diaEnZona(new Date(antes), ZONA_POR_DEFECTO);

export const admiteRespuestas = (conv, partido, ahora = new Date()) =>
  conv.estado === 'enviada' && partido.estado === 'programado' && new Date(partido.fecha) > ahora;

/**
 * Aplica `cambiar` sobre la versión actual y guarda. Si alguien escribió en el medio, relee y
 * vuelve a aplicarlo. `cambiar` puede devolver `false` para no guardar nada.
 */
export async function modificarConvocatoria(id, cambiar) {
  for (let intento = 0; intento < 6; intento += 1) {
    const doc = await Convocatoria.findById(id);
    if (!doc) return null;
    if (cambiar(doc) === false) return doc;
    try {
      return await doc.save();
    } catch (error) {
      if (error.name !== 'VersionError') throw error;
    }
  }
  throw new Error('La convocatoria está cambiando, probá de nuevo');
}

export const partidoParaConvocar = (id) =>
  Partido.findById(id)
    .select('fecha fechaConfirmada estado modalidad categoria competencia equipoLocal equipoVisitante sede cancha ubicacion')
    .populate('equipoLocal equipoVisitante', 'nombre escudo')
    .populate('sede', 'nombre')
    .lean();

/**
 * Pone la convocatoria al día con su partido y avisa a los convocados.
 *
 * Compara contra lo último avisado en vez de confiar en la ruta que hizo el cambio: a un partido se
 * lo edita desde varios lados. Por eso se puede llamar las veces que haga falta.
 */
export async function sincronizarConPartido(conv, partido) {
  if (conv.estado === 'borrador' || !partido) return conv;
  let aviso = null;
  const doc = await modificarConvocatoria(conv._id, (c) => {
    aviso = null;
    // Se quedó sin fecha: ese día no se juega. Al ponerle otra se vuelve a preguntar.
    const sinFecha = partido.estado === 'programado' && partido.fechaConfirmada === false;
    const seCancelo = sinFecha || ['cancelado', 'suspendido'].includes(partido.estado);
    if (seCancelo) {
      if (c.estado === 'cerrada') return false;
      c.estado = 'cerrada';
      aviso = { que: sinFecha ? 'suspendido' : partido.estado };
      return true;
    }
    if (partido.estado !== 'programado') return false;

    const lugar = lugarDe(partido);
    const cambioFecha = +new Date(c.fechaPartido) !== +new Date(partido.fecha);
    if (c.estado === 'enviada' && !cambioFecha && c.lugarPartido === lugar) return false;

    const preguntar = cambioFecha && hayQuePreguntarDeNuevo(c.fechaPartido, partido.fecha);
    if (preguntar) {
      for (const j of c.jugadores) {
        if (j.respuesta !== 'sin_respuesta') j.respuestaPrevia = j.respuesta;
        j.set({ respuesta: 'sin_respuesta', motivo: '', respondidoEn: null, porStaff: false });
      }
    }
    aviso = { que: preguntar ? 'preguntar' : 'detalle' };
    c.set({ estado: 'enviada', fechaPartido: partido.fecha, lugarPartido: lugar });
    return true;
  });

  // Corregir un partido viejo no le interesa a nadie en la campana.
  if (doc && aviso && new Date(partido.fecha) > new Date(Date.now() - UN_DIA)) {
    const citados = doc.jugadores.filter((j) => j.lugar === 'convocado').map((j) => j.jugador);
    await crearAviso(await usuariosDeJugadores(citados), {
      tipo: 'convocatoria-cambiada',
      ...textoConvocatoriaCambiada({ que: aviso.que, fecha: partido.fecha, lugar: lugarDe(partido) }),
      link: '/partidos',
      app: 'manager',
      entidad: 'convocatoria',
      entidadId: doc._id,
    });
  }
  return doc;
}

/** Tras editar un partido. */
export async function sincronizarPartido(partidoId) {
  const convs = await Convocatoria.find({ partido: partidoId, estado: { $ne: 'borrador' } }).lean();
  if (!convs.length) return;
  const partido = await partidoParaConvocar(partidoId);
  for (const c of convs) await sincronizarConPartido(c, partido);
}
