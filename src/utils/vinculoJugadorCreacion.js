// utils/vinculoJugadorCreacion.js
//
// Lógica pura para la solicitud 'usuario-crear-jugador': cómo se arma la ficha al aprobarla
// (¿queda vinculada al creador?) y cómo se detecta una solicitud pendiente repetida.
// Sin acceso a la base: se testea aislada en tests/unit.

// Campos que decide el servidor. Si vienen dentro de datosPropuestos (los manda el cliente),
// se descartan: nadie debe poder crear una ficha ya vinculada a otra cuenta.
const CAMPOS_DE_CONTROL = ['_id', 'userId', 'perfilReclamado', 'creadoPor', 'administradores', 'activo', 'verificado'];

/** Nombre comparable: sin mayúsculas, sin tildes, con espacios colapsados. */
export function normalizarNombre(nombre) {
  return String(nombre ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** Copia de datosPropuestos sin los campos que controla el servidor. */
export function datosJugadorDesdeSolicitud(datosPropuestos = {}) {
  const limpio = { ...(datosPropuestos ?? {}) };
  for (const campo of CAMPOS_DE_CONTROL) delete limpio[campo];
  return limpio;
}

/**
 * Datos para crear el Jugador al aprobar la solicitud.
 *
 * - Si el creador todavía no tiene una ficha propia: la ficha queda vinculada (`userId`) y
 *   reclamada (`perfilReclamado`), como una ficha reclamada por invitación.
 * - Si ya tiene una: la ficha se crea SIN dueño (userId null, no reclamada). El creador queda
 *   como administrador, igual que antes de esta regla. Así no se generan dos fichas propias.
 */
export function construirJugadorDesdeSolicitud({ datosPropuestos, creadoPor, creadorYaTienePerfil }) {
  const vincular = !creadorYaTienePerfil;
  return {
    ...datosJugadorDesdeSolicitud(datosPropuestos),
    creadoPor,
    administradores: [creadoPor],
    userId: vincular ? creadoPor : null,
    perfilReclamado: vincular,
    activo: true,
  };
}

/**
 * true si alguna solicitud pendiente del mismo creador ya pide una ficha con ese nombre.
 * `pendientes` son documentos con `datosPropuestos.nombre` (la consulta la hace el llamante).
 */
export function hayDuplicadoPendiente(pendientes, nombre) {
  const buscado = normalizarNombre(nombre);
  if (!buscado) return false;
  return (pendientes ?? []).some((s) => normalizarNombre(s?.datosPropuestos?.nombre) === buscado);
}
