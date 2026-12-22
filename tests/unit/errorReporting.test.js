import { describe, test, expect, jest } from '@jest/globals';
import { crearReporteadorError } from '../../src/utils/errorReporting.js';

const loggerFalso = () => ({ info: jest.fn(), error: jest.fn(), warn: jest.fn() });

describe('reportarError', () => {
  test('sin SENTRY_DSN solo loguea y no lanza', () => {
    const logger = loggerFalso();
    const reportar = crearReporteadorError({ logger, env: {} });

    expect(() => reportar(new Error('boom'), { path: '/x', method: 'GET' })).not.toThrow();
    expect(logger.error).toHaveBeenCalledTimes(1);
    const registro = logger.error.mock.calls[0][0];
    expect(registro.message).toBe('boom');
    expect(registro.path).toBe('/x');
  });

  test('con SENTRY_DSN vacía se comporta como sin DSN', () => {
    const logger = loggerFalso();
    const reportar = crearReporteadorError({ logger, env: { SENTRY_DSN: '' } });
    reportar(new Error('boom'));
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0].message).toBe('boom');
  });

  test('con SENTRY_DSN usa el punto de enganche (hoy solo loguea, una vez)', () => {
    const logger = loggerFalso();
    const reportar = crearReporteadorError({ logger, env: { SENTRY_DSN: 'https://x@o0.ingest/1' } });
    reportar(new Error('boom'), { path: '/y' });
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0].message).toMatch(/Sentry pendiente/);
  });

  test('si el logger falla, no rompe la respuesta (no lanza)', () => {
    const logger = { error: () => { throw new Error('logger roto'); } };
    const reportar = crearReporteadorError({ logger, env: {} });
    expect(() => reportar(new Error('boom'))).not.toThrow();
  });

  test('acepta valores que no son Error', () => {
    const logger = loggerFalso();
    const reportar = crearReporteadorError({ logger, env: {} });
    expect(() => reportar('texto suelto')).not.toThrow();
    expect(logger.error.mock.calls[0][0].message).toBe('texto suelto');
  });
});
