// middleware/requestLogger.js
import { randomUUID } from 'crypto';
import logger from '../utils/logger.js';

export const requestLogger = (req, res, next) => {
  const start = Date.now();
  // Id por request: se expone al cliente en X-Request-Id y viaja en cada línea de log.
  req.id = randomUUID();
  res.setHeader('X-Request-Id', req.id);

  // Log when response is finished
  res.on('finish', () => {
    const duration = Date.now() - start;
    const logData = {
      requestId: req.id,
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      duration: `${duration}ms`,
      ip: req.ip,
      userAgent: req.get('user-agent'),
      user: req.user?.uid || 'anonymous',
    };

    if (res.statusCode >= 400) {
      logger.warn(logData);
    } else {
      logger.info(logData);
    }
  });

  next();
};
