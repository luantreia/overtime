import { promedioContraido, cumpleMinimoPartidos } from '../../src/utils/contraccion.js';

describe('promedioContraido', () => {
  test('con n=0 devuelve la media global', () => {
    expect(promedioContraido(0, 0, 0.5, 5)).toBeCloseTo(0.5);
  });
  test('con 1 de 1 partido no llega a 100%', () => {
    expect(promedioContraido(1, 1, 0.5, 5)).toBeLessThan(0.6);
  });
  test('con n grande se acerca a la tasa observada', () => {
    const observado = 40 / 50;
    expect(Math.abs(promedioContraido(40, 50, 0.5, 5) - observado)).toBeLessThan(0.05);
  });
  test('rechaza pesoPrior inválido', () => {
    expect(() => promedioContraido(1, 2, 0.5, undefined)).toThrow();
    expect(() => promedioContraido(1, 2, 0.5, -1)).toThrow();
  });
});

describe('cumpleMinimoPartidos', () => {
  test('compara contra el mínimo recibido', () => {
    expect(cumpleMinimoPartidos(2, 3)).toBe(false);
    expect(cumpleMinimoPartidos(3, 3)).toBe(true);
  });
});
