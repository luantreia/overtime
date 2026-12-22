// Selección del adaptador de correo por nombre (variable CORREO_PROVEEDOR).
// Este módulo no importa el logger: las dependencias llegan por parámetro.
//
// Para agregar un proveedor real (p. ej. Resend):
//   1. Crear src/services/correo/adaptadores/<nombre>.js exportando un factory
//      que devuelva { nombre, enviar({ para, asunto, html, texto }) }.
//   2. Registrarlo en ADAPTADORES de este archivo.
//   3. Poner la API key en el entorno (nunca en el repo).
import { crearAdaptadorConsola } from './adaptadores/consola.js';
import { crearAdaptadorNoop } from './adaptadores/noop.js';

export const ADAPTADORES = {
  consola: crearAdaptadorConsola,
  noop: crearAdaptadorNoop,
};

export const PROVEEDOR_DEFAULT = 'consola';

export const seleccionarAdaptador = (nombre, deps = {}) => {
  const clave = (nombre || PROVEEDOR_DEFAULT).trim().toLowerCase();
  const factory = Object.prototype.hasOwnProperty.call(ADAPTADORES, clave)
    ? ADAPTADORES[clave]
    : null;
  if (!factory) {
    throw new Error(
      `CORREO_PROVEEDOR desconocido: "${nombre}". Válidos: ${Object.keys(ADAPTADORES).join(', ')}`
    );
  }
  return factory(deps);
};
