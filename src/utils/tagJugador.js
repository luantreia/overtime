// Tag de jugador: identificador único, parecido al nombre de usuario de Instagram.
// El nombre puede repetirse (hay dos "Sofía González"); el tag no.
//
// Formato: 3 a 24 caracteres, minúsculas, letras sin acentos, números, punto y guion bajo.
// Debe empezar y terminar con letra o número, y no tiene puntos seguidos.
// Ejemplos: sofia.gonzalez, sofia.gonzalez2, dt_norte.

export const TAG_MIN = 3;
export const TAG_MAX = 24;
const TAG_BASE_FALLBACK = 'jugador';

const REGEX_TAG = /^[a-z0-9](?:[a-z0-9._]*[a-z0-9])?$/;

/** Devuelve true si el texto cumple el formato del tag (no mira si está libre). */
export function tagValido(tag) {
  if (typeof tag !== 'string') return false;
  if (tag.length < TAG_MIN || tag.length > TAG_MAX) return false;
  if (tag.includes('..')) return false;
  return REGEX_TAG.test(tag);
}

/** Pasa un nombre libre a la base del tag: sin acentos, minúsculas, espacios a puntos. */
export function baseDesdeNombre(nombre) {
  const limpio = String(nombre ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._]/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/^[._]+|[._]+$/g, '');

  let base = limpio || TAG_BASE_FALLBACK;
  if (base.length < TAG_MIN) base = `${base}.${TAG_BASE_FALLBACK}`;
  return recortarEnPalabra(base, TAG_MAX - 2);
}

/**
 * Corta la base sin partir palabras: toma palabras completas (separadas por punto) mientras
 * entren en `max`. Si la primera palabra sola no entra, la corta a la fuerza.
 */
function recortarEnPalabra(base, max) {
  if (base.length <= max) return base;
  const partes = base.split('.');
  let salida = '';
  for (const parte of partes) {
    const candidato = salida ? `${salida}.${parte}` : parte;
    if (candidato.length > max) break;
    salida = candidato;
  }
  if (!salida) salida = base.slice(0, max);
  return salida.replace(/[._]+$/g, '');
}

/**
 * Busca el primer tag libre para el nombre: base, base2, base3...
 * `existe(tag)` es async y dice si el tag ya lo usa otro jugador.
 */
export async function generarTagLibre(nombre, existe) {
  const base = baseDesdeNombre(nombre);
  for (let n = 1; n < 10000; n++) {
    const sufijo = n === 1 ? '' : String(n);
    const candidato = `${base.slice(0, TAG_MAX - sufijo.length)}${sufijo}`;
    if (!(await existe(candidato))) return candidato;
  }
  throw new Error(`No se encontró tag libre para "${nombre}"`);
}

/** Normaliza un tag que llega del cliente (espacios y mayúsculas fuera). */
export function normalizarTag(tag) {
  return String(tag ?? '').trim().toLowerCase();
}

/** true si otro jugador ya usa ese tag. `excluirId` es el propio jugador al editar. */
export async function tagEnUso(Modelo, tag, excluirId) {
  const filtro = { tag };
  if (excluirId) filtro._id = { $ne: excluirId };
  return !!(await Modelo.exists(filtro));
}
