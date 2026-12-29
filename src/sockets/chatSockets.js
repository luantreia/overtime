import { RX_SALA_CHAT } from '../models/Chat/MensajeChat.js';
import { roomChat } from '../services/chatService.js';

/**
 * Chat público: por socket sólo se escucha, y no pide login. Escribir y reportar va por REST
 * (routes/chat.js), que es donde se valida la cuenta.
 */
export function registerChatSockets(socket) {
  socket.on('chat:join', (datos, listo) => {
    const sala = datos?.sala;
    const ok = typeof sala === 'string' && RX_SALA_CHAT.test(sala);
    if (ok) socket.join(roomChat(sala));
    if (typeof listo === 'function') listo({ ok });
  });

  socket.on('chat:leave', (datos) => {
    if (typeof datos?.sala === 'string') socket.leave(roomChat(datos.sala));
  });
}
