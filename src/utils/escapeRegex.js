// Escapa los metacaracteres de una expresión regular. Usar SIEMPRE antes de
// `new RegExp(textoDelUsuario)`: sin escapar, un patrón como `(a+)+$` cuelga el
// proceso (ReDoS) y caracteres como `(` tiran SyntaxError => 500.
export const escapeRegex = (texto) => String(texto ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// RegExp case-insensitive a partir de texto del usuario, ya escapado y recortado.
export const regexBusqueda = (texto) => new RegExp(escapeRegex(String(texto ?? '').trim()), 'i');

const VARIANTES = { a: 'aáàäâã', e: 'eéèëê', i: 'iíìïî', o: 'oóòöôõ', u: 'uúùüû', n: 'nñ', c: 'cç' };
const MAX_PALABRAS = 6;

/**
 * Una RegExp por palabra, para buscar personas como las escribe la gente: sin importar tildes,
 * mayúsculas, orden ni espacios de más. Quien busca tiene que exigir que coincidan todas.
 */
export const regexPorPalabra = (texto) =>
  String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_PALABRAS)
    .map((palabra) => new RegExp(escapeRegex(palabra).replace(/[aeiounc]/g, (l) => `[${VARIANTES[l]}]`), 'i'));

export default escapeRegex;
