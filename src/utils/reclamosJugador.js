// utils/reclamosJugador.js
//
// Reglas de los reclamos de fichas de jugador, sin base ni red.
//
// La comunidad se autogestiona: primero responde quien ya maneja la ficha. A los admins de Overtime
// les llega sólo si nadie responde en DIAS_RESPUESTA días, o si el dueño actual no está de acuerdo.

export const DIAS_RESPUESTA = 7;
export const TIPOS_RECLAMO = ['jugador-claim', 'usuario-solicitar-admin-jugador'];
const MAX_MOTIVO = 500;

export const esReclamo = (tipo) => TIPOS_RECLAMO.includes(tipo);

/** Hasta cuándo tiene para responder quien maneja la ficha. */
export const venceRespuesta = (createdAt) =>
  new Date(new Date(createdAt).getTime() + DIAS_RESPUESTA * 24 * 60 * 60 * 1000);

/**
 * ¿La ficha ya es de otra persona? Se mira la ficha y no lo que dice la solicitud: un reclamo que
 * nació sobre una ficha libre pasa a ser una disputa si mientras tanto otro se la quedó.
 */
export const tieneOtroDuenio = (jugador, reclamante) =>
  Boolean(jugador?.userId) && String(jugador.userId) !== String(reclamante ?? '');

export const limpiarMotivo = (texto) =>
  typeof texto === 'string' ? texto.trim().slice(0, MAX_MOTIVO) : '';

/**
 * Quiénes responden primero, sin contar a quien lo pide (nadie resuelve su propio pedido).
 *  - Ficha con otro dueño: sólo el dueño. Quien la creó no puede entregarla por él.
 *  - Ficha libre: quien la creó y sus administradores.
 *  - Pedido de administrarla: cualquiera de los anteriores.
 */
export function respondenPrimero(tipo, jugador, reclamante) {
  if (!jugador) return [];
  const duenio = tieneOtroDuenio(jugador, reclamante) ? [jugador.userId] : [];
  const gestores = [jugador.creadoPor, ...(jugador.administradores ?? [])];
  const ids = tipo === 'jugador-claim' && duenio.length ? duenio : [...duenio, ...gestores];
  return [...new Set(ids.filter(Boolean).map(String))].filter((id) => id !== String(reclamante ?? ''));
}

/** Pasa la ficha al reclamante (in place). El dueño anterior deja de administrarla. */
export function pasarFicha(jugador, nuevoDuenio) {
  const nuevo = String(nuevoDuenio);
  const anterior = tieneOtroDuenio(jugador, nuevo) ? String(jugador.userId) : null;
  jugador.userId = nuevo;
  jugador.perfilReclamado = true;
  if (anterior) {
    jugador.administradores = (jugador.administradores ?? []).filter((id) => String(id) !== anterior);
    // Quien creó la ficha también la administra: sin esto el dueño anterior seguiría pudiendo editarla.
    if (String(jugador.creadoPor ?? '') === anterior) jugador.creadoPor = nuevo;
  }
  if (!(jugador.administradores ?? []).some((id) => String(id) === nuevo)) jugador.administradores.push(nuevo);
  return { duenioAnterior: anterior };
}
