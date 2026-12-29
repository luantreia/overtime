// services/chatService.js
//
// Chat público (Overtime TV). Leer es libre y escribir pide cuenta. Reportar pide además el email
// verificado: si no, una sola persona con tres cuentas inventadas borra lo que quiera.
// Modera la comunidad: con 1 reporte el mensaje queda con aviso y con 3 se borra.

import MensajeChat, { LARGO_MAXIMO_CHAT } from '../models/Chat/MensajeChat.js';
import Usuario from '../models/Usuario.js';
import { getIo } from './socketRegistry.js';

export const REPORTES_PARA_AVISO = 1;
export const REPORTES_PARA_BORRAR = 3;
const ESPERA_ENTRE_MENSAJES_MS = 3000;
const MENSAJES_POR_CARGA = 50;

/** Room de Socket.IO de una sala de chat. */
export const roomChat = (sala) => `chat:${sala}`;

/** Error con status HTTP y un `codigo` que el frontend puede distinguir. */
const falla = (status, message, codigo) => Object.assign(new Error(message), { status, codigo });

const emitir = (sala, evento, datos) => getIo()?.to(roomChat(sala)).emit(evento, { sala, ...datos });

/** Lo público de un mensaje. `mio` y `yaReporte` sólo valen para quien pregunta. */
const aPublico = (m, uid) => ({
  _id: String(m._id),
  sala: m.sala,
  nombre: m.nombre,
  texto: m.texto,
  estado: m.estado,
  createdAt: m.createdAt,
  mio: Boolean(uid) && m.usuario === uid,
  yaReporte: Boolean(uid) && m.reportes.includes(uid),
});

async function buscarCuenta(uid) {
  const usuario = await Usuario.findById(uid).select('nombre emailVerificado').lean();
  if (!usuario) throw falla(401, 'Tu cuenta ya no existe', 'sin_cuenta');
  return usuario;
}

/** Últimos mensajes de la sala, del más viejo al más nuevo. */
export async function listar(sala, uid = null) {
  const mensajes = await MensajeChat.find({ sala, estado: { $ne: 'borrado' } })
    .sort({ createdAt: -1, _id: -1 })
    .limit(MENSAJES_POR_CARGA)
    .lean();
  return mensajes.reverse().map((m) => aPublico(m, uid));
}

export async function publicar({ sala, uid, texto }) {
  const limpio = typeof texto === 'string' ? texto.replace(/\s+/g, ' ').trim() : '';
  if (!limpio) throw falla(400, 'Escribí un mensaje', 'vacio');
  if (limpio.length > LARGO_MAXIMO_CHAT) throw falla(400, `El mensaje puede tener hasta ${LARGO_MAXIMO_CHAT} caracteres`, 'largo');

  const usuario = await buscarCuenta(uid);
  const reciente = await MensajeChat.exists({ usuario: uid, createdAt: { $gt: new Date(Date.now() - ESPERA_ENTRE_MENSAJES_MS) } });
  if (reciente) throw falla(429, 'Esperá unos segundos antes de mandar otro mensaje', 'muy_seguido');

  const mensaje = await MensajeChat.create({ sala, usuario: uid, nombre: usuario.nombre, texto: limpio });
  emitir(sala, 'chat:mensaje', { mensaje: aPublico(mensaje, null) });
  return aPublico(mensaje, uid);
}

/** Suma el reporte de una cuenta (una vez por mensaje) → { estado }. */
export async function reportar({ id, uid }) {
  const { emailVerificado } = await buscarCuenta(uid);
  if (!emailVerificado) throw falla(403, 'Confirmá tu email para reportar mensajes', 'email_sin_verificar');
  // En una sola operación: dos reportes simultáneos no pueden pisarse ni contar mal.
  const mensaje = await MensajeChat.findOneAndUpdate(
    { _id: id, estado: { $ne: 'borrado' }, usuario: { $ne: uid }, reportes: { $ne: uid } },
    [
      { $set: { reportes: { $concatArrays: ['$reportes', [{ $literal: uid }]] } } },
      {
        $set: {
          estado: {
            $switch: {
              branches: [
                { case: { $gte: [{ $size: '$reportes' }, REPORTES_PARA_BORRAR] }, then: 'borrado' },
                { case: { $gte: [{ $size: '$reportes' }, REPORTES_PARA_AVISO] }, then: 'reportado' },
              ],
              default: '$estado',
            },
          },
        },
      },
    ],
    { new: true },
  ).lean();

  if (!mensaje) {
    const actual = await MensajeChat.findById(id).lean();
    if (!actual || actual.estado === 'borrado') throw falla(404, 'Ese mensaje ya no está', 'no_existe');
    if (actual.usuario === uid) throw falla(400, 'No podés reportar tu propio mensaje', 'propio');
    return { estado: actual.estado }; // ya lo había reportado
  }

  emitir(mensaje.sala, mensaje.estado === 'borrado' ? 'chat:borrado' : 'chat:reportado', { _id: String(mensaje._id) });
  return { estado: mensaje.estado };
}

/** Borra quien lo escribió, o el Super Admin como última instancia. */
export async function borrar({ id, uid, esAdmin = false }) {
  const mensaje = await MensajeChat.findOneAndUpdate(
    { _id: id, estado: { $ne: 'borrado' }, ...(esAdmin ? {} : { usuario: uid }) },
    { $set: { estado: 'borrado' } },
    { new: true },
  ).lean();
  if (!mensaje) throw falla(404, 'Ese mensaje no está o no es tuyo', 'no_existe');
  emitir(mensaje.sala, 'chat:borrado', { _id: String(mensaje._id) });
}
