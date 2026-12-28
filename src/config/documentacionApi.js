/** Swagger muestra el mapa completo de la API: en producción sólo si se pide con ENABLE_API_DOCS=true. */
export const documentacionHabilitada = (env = process.env) =>
  env.NODE_ENV !== 'production' || env.ENABLE_API_DOCS === 'true';
