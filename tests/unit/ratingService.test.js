import { kFactor, expectedScore } from '../../src/services/ratingService.js';

describe('kFactor', () => {
  test('provisional con menos de 30 partidos', () => {
    expect(kFactor(0, 1500)).toBe(32);
    expect(kFactor(29, 2500)).toBe(32);
  });
  test('rating alto con 30 o más partidos', () => {
    expect(kFactor(30, 2401)).toBe(16);
  });
  test('caso general', () => {
    expect(kFactor(30, 1500)).toBe(24);
    expect(kFactor(undefined, 1500)).toBe(32);
  });
});

describe('expectedScore', () => {
  test('igualdad de rating da 0.5', () => {
    expect(expectedScore(1500, 1500)).toBeCloseTo(0.5);
  });
  test('400 puntos de diferencia dan ~0.909 al favorito', () => {
    expect(expectedScore(1900, 1500)).toBeCloseTo(0.9091, 3);
  });
  test('probabilidades complementarias suman 1', () => {
    expect(expectedScore(1600, 1450) + expectedScore(1450, 1600)).toBeCloseTo(1);
  });
  test('el favorito tiene esperado mayor que el underdog', () => {
    expect(expectedScore(1700, 1500)).toBeGreaterThan(0.5);
  });
});
