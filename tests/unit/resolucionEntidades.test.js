import { puntuarCoincidencia, normalizarParaComparar } from '../../src/utils/puntuarCoincidencia.js';

describe('puntuarCoincidencia', () => {
  test('ignora acentos y mayúsculas: Matias Zayas vs Matías Zayas = 1', () => {
    expect(puntuarCoincidencia('Matias Zayas', 'Matías Zayas')).toBe(1);
  });

  test('nombres muy distintos puntúan bajo', () => {
    expect(puntuarCoincidencia('Sugar', 'Matias Zayas')).toBeLessThan(0.7);
  });

  test('tipeo menor puntúa alto pero no 1', () => {
    const p = puntuarCoincidencia('Matias Zayas', 'Matias Zayass');
    expect(p).toBeGreaterThan(0.9);
    expect(p).toBeLessThan(1);
  });

  test('es simétrica', () => {
    expect(puntuarCoincidencia('Juan Perez', 'Perez Juan')).toBeCloseTo(puntuarCoincidencia('Perez Juan', 'Juan Perez'));
  });

  test('normalizarParaComparar colapsa espacios y quita acentos', () => {
    expect(normalizarParaComparar('  Matías   Zayas ')).toBe('matias zayas');
  });
});
