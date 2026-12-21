// validators/queryEnums.js
// Valida valores de query string contra los enums de un schema de Mongoose.
// Motivo: `?estado=foo` llega directo a la query de Mongo y devuelve 0 resultados
// sin error. Con esto la ruta responde 400 con los valores válidos (DECISIONES.md, "API y estados").

/**
 * Devuelve la lista de valores válidos de un campo enum de un modelo.
 * @param {import('mongoose').Model} Modelo
 * @param {string} campo
 */
export const valoresEnum = (Modelo, campo) => {
  const path = Modelo.schema.path(campo);
  if (!path || !Array.isArray(path.enumValues)) {
    throw new Error(`El campo ${campo} no es un enum de ${Modelo.modelName}`);
  }
  return [...path.enumValues];
};

/**
 * Si `valor` (string o array) tiene algún valor fuera de `validos`, devuelve el detalle del error.
 * Si es válido o está ausente, devuelve null.
 */
export const enumInvalido = (valor, validos) => {
  if (valor === undefined || valor === null || valor === '') return null;
  const lista = Array.isArray(valor) ? valor : [valor];
  const invalidos = lista.filter((v) => typeof v !== 'string' || !validos.includes(v));
  return invalidos.length > 0 ? { invalidos, valoresValidos: validos } : null;
};
