import logger from '../utils/logger.js';
import { reportarError } from '../utils/errorReporting.js';

// Formato de error único del backend (DECISIONES.md, "API y estados"):
//   { error: string, codigo: string, detalle: any | null }
export class AppError extends Error {
  constructor(message, statusCode, codigo = null, detalle = null) {
    super(message);
    this.statusCode = statusCode;
    this.codigo = codigo;
    this.detalle = detalle;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

const respuestaError = (res, status, error, codigo, detalle = null) =>
  res.status(status).json({ error, codigo, detalle });

export const errorHandler = (err, req, res, next) => {
  err.statusCode = err.statusCode || 500;
  err.message = err.message || 'Error interno del servidor';

  const contexto = {
    statusCode: err.statusCode,
    path: req.path,
    method: req.method,
    ip: req.ip,
    user: req.user?.uid || 'anonymous',
  };

  // Errores 500: se reportan (logger y, si hay SENTRY_DSN, Sentry). El resto, solo log.
  if (err.statusCode >= 500) {
    reportarError(err, contexto);
  } else {
    logger.error({ message: err.message, ...contexto });
  }

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    const message = Object.values(err.errors)
      .map(e => e.message)
      .join(', ');
    return respuestaError(res, 400, message, 'VALIDACION');
  }

  // Mongoose duplicate key error
  if (err.code === 11000) {
    const field = Object.keys(err.keyValue)[0];
    return respuestaError(res, 409, `${field} ya existe`, 'DUPLICADO', { campo: field });
  }

  // Mongoose CastError (invalid ObjectId)
  if (err.name === 'CastError') {
    return respuestaError(res, 400, `Valor inválido para ${err.path}`, 'CAST_INVALIDO', { campo: err.path });
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    return respuestaError(res, 401, 'Token inválido', 'TOKEN_INVALIDO');
  }

  if (err.name === 'TokenExpiredError') {
    return respuestaError(res, 401, 'Token expirado', 'TOKEN_EXPIRADO');
  }

  // Default error response
  const body = {
    error: err.message,
    codigo: err.codigo || 'ERROR_INTERNO',
    detalle: err.detalle ?? null,
  };

  // Include stack trace in development mode
  if (process.env.NODE_ENV === 'development') {
    body.stack = err.stack;
  }

  res.status(err.statusCode).json(body);
};
