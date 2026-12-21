// utils/healthHandler.js
// GET /health: estado de la conexión a Mongo. 200 si está conectado, 503 si no.
import mongoose from 'mongoose';

const ESTADOS = {
  0: 'desconectado',
  1: 'conectado',
  2: 'conectando',
  3: 'desconectando',
};

// Función pura: recibe el readyState de mongoose y devuelve {status, body}.
export const construirRespuestaHealth = (readyState, uptime) => {
  const ok = readyState === 1;
  return {
    status: ok ? 200 : 503,
    body: {
      status: ok ? 'ok' : 'degradado',
      mongo: ESTADOS[readyState] ?? 'desconocido',
      uptime: Math.round(uptime),
    },
  };
};

export const healthHandler = (req, res) => {
  const { status, body } = construirRespuestaHealth(mongoose.connection.readyState, process.uptime());
  res.status(status).json(body);
};
