import { jest } from '@jest/globals';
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
