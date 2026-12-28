import rateLimit from 'express-rate-limit';

/**
 * Límite de pedidos de "olvidé mi contraseña". El loginLimiter no sirve acá: no cuenta las
 * respuestas exitosas, y esta ruta responde siempre 200 para no revelar qué emails existen.
 *
 * El límite por email cuenta igual exista o no la cuenta, así que el 429 tampoco lo revela.
 * El de IP es más holgado: en un torneo muchos comparten el wifi.
 */
const UNA_HORA = 60 * 60 * 1000;
const message = { error: 'Ya pediste varios links. Esperá una hora antes de volver a probar.' };
const comun = { windowMs: UNA_HORA, standardHeaders: true, legacyHeaders: false, message };

const emailDe = (req) => (typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '');

export const crearLimiteOlvidePassword = ({ porEmail = 5, porIp = 30 } = {}) => [
  rateLimit({ ...comun, limit: porIp }),
  rateLimit({ ...comun, limit: porEmail, keyGenerator: emailDe, skip: (req) => !emailDe(req) }),
];
