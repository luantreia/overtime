import { jest } from '@jest/globals';
import { construirRespuestaHealth } from '../../src/utils/healthHandler.js';
import { requestLogger } from '../../src/middleware/requestLogger.js';

const mockRes = () => ({
  statusCode: 200,
  body: null,
  headers: {},
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
  setHeader(k, v) { this.headers[k] = v; },
  on() {},
});

describe('construirRespuestaHealth', () => {
  test('200 cuando Mongo está conectado (readyState 1)', () => {
    const r = construirRespuestaHealth(1, 12.7);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'ok', mongo: 'conectado', uptime: 13 });
  });

  test('503 cuando Mongo está desconectado (readyState 0)', () => {
    const r = construirRespuestaHealth(0, 1);
    expect(r.status).toBe(503);
    expect(r.body.mongo).toBe('desconectado');
  });
});

describe('requestLogger', () => {
  test('asigna req.id y el header X-Request-Id', () => {
    const req = { method: 'GET', path: '/x', get: () => 'ua', ip: '127.0.0.1' };
    const res = mockRes();
    let llamado = false;
    requestLogger(req, res, () => { llamado = true; });
    expect(llamado).toBe(true);
    expect(req.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers['X-Request-Id']).toBe(req.id);
  });
});
