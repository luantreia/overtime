// Lógica pura del endpoint /api/health (informe 88). Separada de server.js para poder testearla.

// readyState de mongoose: 0 desconectado, 1 conectado, 2 conectando, 3 desconectando.
export function estadoSalud(readyState, uptimeSegundos) {
  const mongoOk = readyState === 1;
  return {
    estado: mongoOk ? 'ok' : 'degradado',
    httpStatus: mongoOk ? 200 : 503,
    cuerpo: {
      status: mongoOk ? 'ok' : 'degradado',
      mongo: mongoOk ? 'conectado' : 'no_conectado',
      uptimeSegundos: Math.round(uptimeSegundos),
      timestamp: Date.now(),
    },
  };
}
