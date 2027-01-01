// utils/avisosPuros.js
//
// Lógica pura de los avisos: qué destinatarios salen de una lista, quién es DT o admin de un
// equipo, y cómo se arman los textos. Sin acceso a la base ni a sockets, para testearla aislada.

import { permissionImplies, mergePermissions } from '../constants/teamPermissions.js';

/** Uids únicos, sin vacíos, sin el excluido (normalmente quien dispara el aviso). */
export function destinatariosUnicos(uids = [], excluir = []) {
  const excluidos = new Set((excluir ?? []).filter(Boolean).map(String));
  const vistos = new Set();
  for (const uid of uids ?? []) {
    if (uid === null || uid === undefined) continue;
    const limpio = String(uid).trim();
    if (!limpio || excluidos.has(limpio)) continue;
    vistos.add(limpio);
  }
  return [...vistos];
}

/**
 * Uids que gestionan un equipo: creador, administradores y miembros activos con el permiso
 * `trainings.manage` (mismo criterio que hasTeamPermission, sin consultar la base).
 *
 * @param {{creadoPor?: any, administradores?: any[]}} equipo
 * @param {Array<{usuarioId: string, rol: string, permisos?: string[], estado?: string}>} miembros
 */
export function adminsDeEquipo(equipo, miembros = [], permiso = 'trainings.manage') {
  const uids = [];
  if (equipo?.creadoPor) uids.push(String(equipo.creadoPor));
  for (const a of equipo?.administradores ?? []) uids.push(String(a));

  for (const m of miembros ?? []) {
    if (m?.estado && m.estado !== 'activo') continue;
    const permisos = mergePermissions(m.rol, m.permisos ?? []);
    if (permissionImplies(permisos, permiso)) uids.push(String(m.usuarioId));
  }
  return destinatariosUnicos(uids);
}

const formatoFecha = (fecha) => {
  const d = fecha instanceof Date ? fecha : new Date(fecha);
  if (Number.isNaN(d.getTime())) return 'fecha a confirmar';
  return d.toLocaleString('es-AR', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  });
};

export function textoConvocado(fecha) {
  return { titulo: 'Te convocaron para un partido', mensaje: `${formatoFecha(fecha)}. Avisá si vas.` };
}

/** Un partido cargado sin hora se guarda como medianoche UTC exacta, y su día es el UTC. */
export const esSoloDia = (fecha) => new Date(fecha).getTime() % 86400000 === 0;
const formatoPartido = (fecha) => (esSoloDia(fecha)
  ? new Date(fecha).toLocaleDateString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' })
  : formatoFecha(fecha));

/** `fecha` null: el partido todavía no tiene día confirmado. */
export function textoAsignado(puesto, partido, fecha) {
  return {
    titulo: `Te asignaron un partido: ${puesto}`,
    mensaje: `${partido || 'Partido con equipos por definir'}. ${fecha ? formatoPartido(fecha) : 'Fecha a confirmar'}.`.slice(0, 500),
  };
}

export function textoDesignado(puestos, partido, fecha) {
  return {
    titulo: 'A tu equipo le toca arbitrar un partido',
    mensaje: `${partido || 'Partido con equipos por definir'}. ${fecha ? formatoPartido(fecha) : 'Fecha a confirmar'}. Ponen: ${puestos}.`.slice(0, 500),
  };
}

export function textoYaNoDesignado(partido) {
  return { titulo: 'Tu equipo ya no tiene que arbitrar', mensaje: `${partido || 'Partido con equipos por definir'}. Lo cambió la organización.`.slice(0, 500) };
}

export function textoAsignacionCambiada(partido, fecha) {
  return {
    titulo: 'Cambió un partido que tenés asignado',
    mensaje: `${partido || 'Partido con equipos por definir'}. Ahora es ${formatoPartido(fecha)}.`.slice(0, 500),
  };
}

const soloHora = (fecha) => new Date(fecha).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Argentina/Buenos_Aires' });
const elDia = (fecha) => new Date(fecha).toLocaleDateString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' });
const cruce = (p) => `${p.equipoLocal?.nombre ?? 'Por definir'} vs ${p.equipoVisitante?.nombre ?? 'Por definir'}`;
const categoriaDe = (p) => [p.competencia?.modalidad, p.competencia?.categoria].filter(Boolean).join(' ');
/** «sáb 06/03, en Lamadrid». Con partidos en dos sedes, la sede va en cada partido. */
const lugaresDe = (ps) => [...new Set(ps.map((p) => p.ubicacion).filter(Boolean))];
const conLugar = (fecha, ps) => `${elDia(fecha)}${lugaresDe(ps).length === 1 ? `, en ${lugaresDe(ps)[0]}` : ''}`;
const canchaDe = (p, ps) => [lugaresDe(ps).length > 1 ? p.ubicacion : '', p.cancha].filter(Boolean).join(', ');
const suspendido = (p) => p.estado === 'suspendido' || p.estado === 'cancelado';
/** Lo que ya no se juega ese día: suspendido, o sacado de la jornada. */
const yaNoVan = (ps) => [['No se juega', ps.filter(suspendido)], ['Sin fecha por ahora', ps.filter((p) => !suspendido(p))]]
  .filter(([, lista]) => lista.length).map(([que, lista]) => `${que}: ${lista.map(cruce).join(', ')}.`).join(' ');

/** Un partido que se suspendió o canceló, fuera de una jornada. */
export function textoSuspendido({ estado, nombrePartido, fecha }) {
  return { titulo: `Se ${estado === 'cancelado' ? 'canceló' : 'suspendió'} un partido`, mensaje: `${nombrePartido || 'Partido'}. No se juega el ${formatoPartido(fecha)}.`.slice(0, 500) };
}

/** Todo lo que le toca a un equipo ese día, en un solo aviso. */
export function textoJornadaEquipo({ fecha, equipo, juega, arbitra, sacados }) {
  const todos = [...juega, ...arbitra];
  const rival = (p) => (String(p.equipoLocal?._id ?? '') === equipo ? p.equipoVisitante : p.equipoLocal)?.nombre ?? 'rival por definir';
  const partidos = juega.map((p) => `${soloHora(p.fecha)} contra ${rival(p)} (${[categoriaDe(p), canchaDe(p, todos)].filter(Boolean).join(', ')})`);
  const deArbitros = arbitra.map((p) => `${soloHora(p.fecha)} ${cruce(p)}`);
  let titulo = 'Cambió la jornada';
  if (juega.length) titulo = `${juega.length === 1 ? 'Tu equipo juega' : `Tu equipo juega ${juega.length} partidos`} el ${elDia(fecha)}`;
  else if (arbitra.length) titulo = `Tu equipo arbitra el ${elDia(fecha)}`;
  return {
    titulo,
    mensaje: [
      partidos.length || deArbitros.length ? `${conLugar(fecha, todos)}.` : '',
      partidos.length ? `${partidos.join('; ')}.` : '',
      deArbitros.length ? `Arbitran: ${deArbitros.join('; ')}.` : '',
      yaNoVan(sacados),
    ].filter(Boolean).join(' ').slice(0, 500),
  };
}

export function textoArbitrajeJornada({ fecha, partidos, sacados }) {
  return {
    titulo: partidos.length ? `Arbitrás el ${elDia(fecha)}` : 'Cambió una jornada que arbitrabas',
    mensaje: [
      partidos.length ? `${conLugar(fecha, partidos)}. ${partidos.map((p) => `${soloHora(p.fecha)} ${cruce(p)}${canchaDe(p, partidos) ? ` (${canchaDe(p, partidos)})` : ''}`).join('; ')}.` : '',
      yaNoVan(sacados),
    ].filter(Boolean).join(' ').slice(0, 500),
  };
}

export function textoDesconvocado(fecha) {
  return { titulo: 'Cambió la convocatoria', mensaje: `Ya no estás convocado para el partido del ${formatoFecha(fecha)}.` };
}

export function textoRecordatorioConvocatoria(fecha) {
  return { titulo: 'Confirmá si jugás', mensaje: `Todavía no respondiste para el partido del ${formatoFecha(fecha)}.` };
}

/** `que`: 'preguntar' (la respuesta anterior ya no vale), 'detalle', 'cancelado' o 'suspendido'. */
export function textoConvocatoriaCambiada({ que, fecha, lugar }) {
  if (que === 'cancelado' || que === 'suspendido') {
    return { titulo: `Partido ${que}`, mensaje: `No se juega el partido del ${formatoFecha(fecha)}.` };
  }
  const cuando = `${formatoFecha(fecha)}${lugar ? `, en ${lugar}` : ''}`;
  return que === 'preguntar'
    ? { titulo: 'Cambió la fecha del partido', mensaje: `Ahora es ${cuando}. Volvé a avisar si vas.` }
    : { titulo: 'Cambió un dato del partido', mensaje: `Ahora es ${cuando}. Tu respuesta sigue igual.` };
}

export function textoRespuestaConvocatoria({ jugador, respuesta, fecha, motivo, urgente, siguiente, corrigeAlStaff }) {
  const va = respuesta === 'voy';
  return {
    titulo: `${urgente ? 'Urgente: ' : ''}${jugador} ${va ? 'va' : 'no va'} al partido`,
    mensaje: [
      `Partido del ${formatoFecha(fecha)}.`,
      !va && motivo ? `Motivo: ${motivo}.` : '',
      corrigeAlStaff ? 'Cambia lo que había cargado el staff.' : '',
      siguiente ? `Primero en espera: ${siguiente}.` : '',
    ].filter(Boolean).join(' '),
  };
}

export function textoNuevoEntrenamiento(fecha) {
  return { titulo: 'Nuevo entrenamiento', mensaje: `Te convocaron: ${formatoFecha(fecha)}.` };
}

const DIA_EN_PLURAL = { lunes: 'los lunes', martes: 'los martes', miercoles: 'los miércoles', jueves: 'los jueves', viernes: 'los viernes', sabado: 'los sábados', domingo: 'los domingos' };
const listar = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs.at(-1)}` : xs[0] ?? '');

export function textoHorarioEntrenamiento({ dias, horaInicio, lugar, cambio = false, termino = false }) {
  const cuando = `${listar(dias.map((d) => DIA_EN_PLURAL[d] ?? d))} a las ${horaInicio}`;
  if (termino) return { titulo: 'Terminó un horario de entrenamiento', mensaje: `Ya no se entrena ${cuando}.` };
  return {
    titulo: cambio ? 'Cambió el horario de entrenamiento' : 'Nuevo horario de entrenamiento',
    mensaje: `Se entrena ${cuando}${lugar ? `, en ${lugar}` : ''}.`,
  };
}

export function textoRecordatorioEntrenamiento({ fecha }) {
  return { titulo: 'Confirmá tu asistencia', mensaje: `Todavía no respondiste para el entrenamiento del ${formatoFecha(fecha)}.` };
}

export function textoEntrenamientoCambiado({ fecha, cancelado }) {
  if (cancelado) {
    return { titulo: 'Entrenamiento cancelado', mensaje: `Se canceló el entrenamiento previsto para ${formatoFecha(fecha)}.` };
  }
  return { titulo: 'Cambió el entrenamiento', mensaje: `Nueva fecha: ${formatoFecha(fecha)}.` };
}

export function textoRespuestaEntrenamiento({ jugador, respuesta, fecha, motivo }) {
  const nombre = jugador || 'Un jugador';
  if (respuesta === 'no_voy') {
    const extra = motivo ? ` Motivo: ${motivo}.` : '';
    return {
      titulo: 'No va al entrenamiento',
      mensaje: `${nombre} no va al entrenamiento del ${formatoFecha(fecha)}.${extra}`,
    };
  }
  return { titulo: 'Confirmó asistencia', mensaje: `${nombre} confirmó que va al entrenamiento del ${formatoFecha(fecha)}.` };
}

/** App donde se resuelve cada tipo de solicitud: lo de jugadores en Manager, el resto en DT. */
export function appParaSolicitud(tipo) {
  const t = String(tipo ?? '');
  return t.startsWith('jugador-') || t === 'usuario-solicitar-admin-jugador' ? 'manager' : 'dt';
}

/** A quién se le avisa y en qué panel lo resuelve: el equipo en el de DT, la organización en el suyo. */
export function destinatariosPorApp(tipo, grupos = {}) {
  const APPS = { gestores: 'organizaciones', equipo: 'dt', competencia: 'organizaciones', organizacion: 'organizaciones', jugador: 'manager' };
  const porApp = {};
  const vistos = new Set();
  for (const grupo of [...Object.keys(APPS).filter((g) => grupos[g]), ...Object.keys(grupos).filter((g) => !APPS[g])]) {
    const app = APPS[grupo] ?? appParaSolicitud(tipo);
    for (const uid of grupos[grupo].map(String)) {
      if (!vistos.has(uid)) (porApp[app] ??= []).push(uid);
      vistos.add(uid);
    }
  }
  return porApp;
}

const QUE_PIDEN = {
  'jugador-equipo-crear': 'Piden sumar un jugador al equipo',
  'jugador-equipo-editar': 'Piden cambiar un contrato',
  'jugador-equipo-eliminar': 'Piden dar de baja a un jugador',
  'participacion-temporada-crear': 'Piden inscribir un equipo',
  'participacion-temporada-actualizar': 'Piden cambiar una inscripción',
  'participacion-temporada-eliminar': 'Piden dar de baja la inscripción de un equipo',
  'jugador-temporada-crear': 'Piden anotar un jugador en la lista',
  'jugador-temporada-actualizar': 'Piden cambiar la lista de buena fe',
  'jugador-temporada-eliminar': 'Piden sacar un jugador de la lista',
  resultadoPartido: 'Proponen un resultado',
  resultadoSet: 'Proponen un resultado',
  editarPartidoCompetencia: 'Piden corregir un partido',
  editarPartidoVideo: 'Proponen un video para un partido',
  'planilla-equipo-oficializacion': 'Piden hacer oficial una planilla',
  'usuario-solicitar-admin-equipo': 'Piden administrar un equipo',
  'usuario-solicitar-admin-organizacion': 'Piden administrar una organización',
  'sede-reclamar': 'Reclaman una sede',
};

/** `contexto` es el de contextoSolicitudes: los nombres para saber de quién se trata sin abrirlo. */
export function textoSolicitudPendiente(tipo, contexto = null) {
  const { jugador, equipo, organizacion, temporada, partido } = contexto ?? {};
  const deQuien = [
    jugador?.nombre, equipo?.nombre, organizacion?.nombre, [temporada?.competencia, temporada?.nombre].filter(Boolean).join(' '), partido?.nombre,
  ].filter(Boolean).join(' · ');
  return {
    titulo: QUE_PIDEN[tipo] ?? (String(tipo).startsWith('estadisticas') ? 'Proponen estadísticas' : 'Hay un pedido para revisar'),
    mensaje: `${deQuien ? `${deQuien}. ` : ''}Abrilo para aprobarlo o rechazarlo.`.slice(0, 500),
  };
}

const deJugador = (nombre) => (nombre ? `el perfil de ${nombre}` : 'un perfil de jugador');

export function textoReclamoNuevo({ tipo, jugador, disputa, dias }) {
  if (tipo === 'usuario-solicitar-admin-jugador') {
    return { titulo: 'Piden administrar un jugador', mensaje: `Alguien quiere administrar ${deJugador(jugador)}. Tenés ${dias} días para responder.` };
  }
  if (disputa) {
    return { titulo: 'Reclaman tu jugador', mensaje: `Otra persona dice que ${deJugador(jugador)} es suyo. Tenés ${dias} días para responder; si no, lo decide Overtime.` };
  }
  return { titulo: 'Reclaman un jugador', mensaje: `Alguien dice que ${deJugador(jugador)} es suyo. Tenés ${dias} días para responder.` };
}

/** Para quien manejaba una ficha libre que alguien reclamó y quedó suya en el momento. */
export function textoFichaReclamada({ jugador, persona }) {
  return {
    titulo: 'Un jugador ya tiene dueño',
    mensaje: `${persona || 'Alguien'} reclamó ${deJugador(jugador)} y ahora es suyo. Vos lo seguís administrando. Si no es esa persona, avisale a Overtime.`,
  };
}

/** Para los admins de Overtime. */
export function textoReclamoEscalado({ jugador, motivo }) {
  const porque = motivo === 'desacuerdo' ? 'El dueño actual no está de acuerdo.' : 'Nadie respondió a tiempo.';
  return { titulo: 'Reclamo para resolver', mensaje: `Reclamo sobre ${deJugador(jugador)}. ${porque}` };
}

/** Para quien reclamó. */
export function textoReclamoEnRevision({ jugador, motivo }) {
  const porque = motivo === 'desacuerdo' ? 'El dueño actual no está de acuerdo' : 'Nadie respondió a tiempo';
  return { titulo: 'Tu reclamo lo revisa Overtime', mensaje: `${porque} con tu pedido sobre ${deJugador(jugador)}. Lo decide un administrador de Overtime.` };
}

/** Para el dueño anterior, cuando lo resolvió otra persona. */
export function textoFichaTransferida(jugador) {
  return { titulo: 'Tu jugador pasó a otra cuenta', mensaje: `Un administrador de Overtime aprobó el reclamo sobre ${deJugador(jugador)}.` };
}

export function textoSolicitudResuelta(estado, motivo) {
  if (estado === 'aceptado') return { titulo: 'Solicitud aprobada', mensaje: 'Tu solicitud fue aprobada.' };
  const extra = motivo ? ` Motivo: ${motivo}.` : '';
  return { titulo: 'Solicitud rechazada', mensaje: `Tu solicitud fue rechazada.${extra}` };
}
