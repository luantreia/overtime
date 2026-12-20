// Escapa los metacaracteres de una expresión regular. Usar SIEMPRE antes de
// `new RegExp(textoDelUsuario)`: sin escapar, un patrón como `(a+)+$` cuelga el
// proceso (ReDoS) y caracteres como `(` tiran SyntaxError => 500.
export const escapeRegex = (texto) => String(texto ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// RegExp case-insensitive a partir de texto del usuario, ya escapado y recortado.
export const regexBusqueda = (texto) => new RegExp(escapeRegex(String(texto ?? '').trim()), 'i');

export default escapeRegex;
