import {
  validarIdHistorial,
  parsearLimiteHistorial,
  recortarHistorial,
  LIMITE_HISTORIAL_DEFAULT,
  LIMITE_HISTORIAL_MAX,
} from '../../src/utils/historialRating.js';

const ID_OK = '507f1f77bcf86cd799439011';

describe('validarIdHistorial', () => {
  test('acepta ObjectId de 24 hex', () => {
    expect(validarIdHistorial(ID_OK)).toBeNull();
  });
  test('rechaza ids mal formados y devuelve codigo ID_INVALIDO', () => {
    for (const malo of ['abc', '507f1f77bcf86cd79943901z', '507f1f77bcf86cd7994390110', '', undefined]) {
      expect(validarIdHistorial(malo)).toEqual({ codigo: 'ID_INVALIDO', detalle: { id: malo } });
    }
  });
});

describe('parsearLimiteHistorial', () => {
  test('ausente o vacío usa default', () => {
    expect(parsearLimiteHistorial(undefined)).toEqual({ limite: LIMITE_HISTORIAL_DEFAULT });
    expect(parsearLimiteHistorial('')).toEqual({ limite: 100 });
  });
  test('acepta enteros entre 1 y 500', () => {
    expect(parsearLimiteHistorial('1')).toEqual({ limite: 1 });
    expect(parsearLimiteHistorial('500')).toEqual({ limite: 500 });
  });
  test('rechaza 0, negativos, decimales, texto y mayores a 500', () => {
    for (const malo of ['0', '-3', '2.5', 'abc', '501', '1e2']) {
      const r = parsearLimiteHistorial(malo);
      expect(r.codigo).toBe('LIMITE_INVALIDO');
      expect(r.detalle.max).toBe(LIMITE_HISTORIAL_MAX);
    }
  });
});

describe('recortarHistorial', () => {
  const serie = [1, 2, 3, 4, 5].map(n => ({ n }));
  test('devuelve los últimos N puntos', () => {
    expect(recortarHistorial(serie, 2)).toEqual([{ n: 4 }, { n: 5 }]);
  });
  test('si el límite supera la serie, devuelve todo', () => {
    expect(recortarHistorial(serie, 100)).toHaveLength(5);
  });
});
