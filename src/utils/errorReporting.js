// Reporte de errores no esperados (500).
//
// Hoy: sin SENTRY_DSN solo se loguea. Con SENTRY_DSN definida, el punto de
// enganche (enviarASentry) también solo loguea, porque @sentry/node NO está
// instalado y no se instala en esta etapa.
//
// Cómo conectar Sentry cuando el dueño instale el paquete (ver TAREAS-DEL-DUEÑO.md, 1):
//   1. npm install @sentry/node   (lo hace el dueño / rama aparte, con tests)
//   2. En server.js, antes de crear la app:
//        import * as Sentry from '@sentry/node';
//        if (process.env.SENTRY_DSN) Sentry.init({ dsn: process.env.SENTRY_DSN,
//          environment: process.env.NODE_ENV || 'development', sendDefaultPii: false });
//   3. Reemplazar el cuerpo de enviarASentry por:
//        Sentry.withScope(scope => { scope.setExtras(contexto); Sentry.captureException(err); });
//   4. Decidir qué no enviar (email, IP, fecha de nacimiento) en beforeSend.
import defaultLogger from './logger.js';

export const crearReporteadorError = ({ logger = defaultLogger, env = process.env } = {}) => {
  const enviarASentry = (err, contexto) => {
    // Punto de enganche: hoy solo loguea. Ver instrucciones arriba.
    logger.error({
      message: 'Error reportado (Sentry pendiente de instalar)',
      error: err?.message,
      stack: err?.stack,
      ...contexto,
    });
  };

  return function reportarError(err, contexto = {}) {
    try {
      if (env.SENTRY_DSN) {
        enviarASentry(err, contexto);
      } else {
        logger.error({
          message: err?.message || String(err),
          stack: err?.stack,
          ...contexto,
        });
      }
    } catch {
      // Reportar un error nunca debe romper la respuesta al cliente.
    }
  };
};

export const reportarError = crearReporteadorError();
