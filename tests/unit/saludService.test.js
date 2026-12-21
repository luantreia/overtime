import { estadoSalud } from '../../src/services/saludService.js';

describe('estadoSalud (/api/health)', () => {
  test('Mongo conectado devuelve 200 y status ok', () => {
    const r = estadoSalud(1, 12.4);
    expect(r.httpStatus).toBe(200);
    expect(r.cuerpo.status).toBe('ok');
    expect(r.cuerpo.mongo).toBe('conectado');
    expect(r.cuerpo.uptimeSegundos).toBe(12);
  });

  test('Mongo no conectado devuelve 503 y status degradado', () => {
    const r = estadoSalud(0, 3);
    expect(r.httpStatus).toBe(503);
    expect(r.cuerpo.status).toBe('degradado');
    expect(r.cuerpo.mongo).toBe('no_conectado');
  });
});
