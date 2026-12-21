import { sanitizarQuery } from '../../src/middleware/sanitizarQuery.js';

const ejecutar = (query) => {
  const req = { query };
  const res = {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  let siguio = false;
  sanitizarQuery(req, res, () => { siguio = true; });
  return { res, siguio };
};

describe('sanitizarQuery', () => {
  test('deja pasar query normal y arrays de strings', () => {
    const { siguio } = ejecutar({ estado: 'programado', id: ['a', 'b'] });
    expect(siguio).toBe(true);
  });

  test('rechaza operador $ en valor anidado', () => {
    const { res, siguio } = ejecutar({ estado: { $ne: 'x' } });
    expect(siguio).toBe(false);
    expect(res.statusCode).toBe(400);
  });

  test('rechaza clave que empieza con $', () => {
    const { res, siguio } = ejecutar({ $where: 'x' });
    expect(siguio).toBe(false);
    expect(res.statusCode).toBe(400);
  });

  test('rechaza clave con punto', () => {
    const { res, siguio } = ejecutar({ 'a.b': '1' });
    expect(siguio).toBe(false);
    expect(res.statusCode).toBe(400);
  });
});
