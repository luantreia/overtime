// utils/camposProtegidos.js
//
// Los PUT que hacen Object.assign(doc, req.body) dejaban reescribir cualquier campo: mover un
// set a otro partido, una inscripción a otra temporada (donde el permiso ya no se chequeó),
// o adueñarse del registro vía creadoPor (auditoría 2026-12-20, #6).
//
// Copia el body sin los campos de identidad/propiedad y sin los refs al padre que se pasen.
const SIEMPRE = ['_id', '__v', 'creadoPor', 'createdAt', 'updatedAt'];

export function sinCamposProtegidos(body, extras = []) {
  const limpio = { ...(body || {}) };
  for (const campo of [...SIEMPRE, ...extras]) delete limpio[campo];
  return limpio;
}
