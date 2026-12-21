// services/socketRegistry.js
//
// Guarda la instancia de Socket.IO para que los servicios que no reciben `io` (avisos, etc.)
// puedan emitir. server.js la registra una sola vez al crear el servidor.

let io = null;

export function setIo(instancia) {
  io = instancia;
}

export function getIo() {
  return io;
}

/** Room privado de un usuario: los avisos se emiten ahí. */
export function roomUsuario(uid) {
  return `user:${String(uid)}`;
}
