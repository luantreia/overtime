// Punto de entrada único para enviar correo desde el backend.
//   await enviarCorreo({ para, asunto, html, texto })
// El adaptador se elige con CORREO_PROVEEDOR (default "consola"). Ver seleccion.js.
import logger from '../../utils/logger.js';
import { seleccionarAdaptador } from './seleccion.js';

const validarMensaje = ({ para, asunto, html, texto }) => {
  if (!para || typeof para !== 'string') throw new Error('enviarCorreo: "para" es obligatorio');
  if (!asunto || typeof asunto !== 'string') throw new Error('enviarCorreo: "asunto" es obligatorio');
  if (!html && !texto) throw new Error('enviarCorreo: falta "html" o "texto"');
};

export const enviarCorreo = async (mensaje, deps = {}) => {
  validarMensaje(mensaje);
  const adaptador = seleccionarAdaptador(process.env.CORREO_PROVEEDOR, { logger, ...deps });
  return adaptador.enviar(mensaje);
};

export { seleccionarAdaptador } from './seleccion.js';
