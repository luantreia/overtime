import { describe, it, expect } from '@jest/globals';
import { resumen, intervaloWilson } from '../../src/utils/estadisticasDescriptivas.js';

describe('resumen', () => {
  it('lista vacía: n=0 y el resto null', () => {
    expect(resumen([])).toEqual({ n: 0, media: null, mediana: null, desvio: null });
  });

  it('[1,2,3,4]: media 2.5, mediana 2.5', () => {
    const r = resumen([1, 2, 3, 4]);
    expect(r.n).toBe(4);
    expect(r.media).toBe(2.5);
    expect(r.mediana).toBe(2.5);
  });

  it('mediana con cantidad impar', () => {
    expect(resumen([5, 1, 3]).mediana).toBe(3);
  });

  it('desvío muestral de [2,4,4,4,5,5,7,9] es sqrt(32/7)', () => {
    expect(resumen([2, 4, 4, 4, 5, 5, 7, 9]).desvio).toBeCloseTo(Math.sqrt(32 / 7), 10);
  });

  it('un solo valor: desvio null', () => {
    const r = resumen([7]);
    expect(r).toEqual({ n: 1, media: 7, mediana: 7, desvio: null });
  });

  it('ignora null, undefined y NaN', () => {
    expect(resumen([1, null, undefined, NaN, 3]).n).toBe(2);
  });
});

describe('intervaloWilson', () => {
  it('n=0 devuelve null (no inventa un intervalo)', () => {
    expect(intervaloWilson(0, 0)).toBeNull();
  });

  it('5 de 10 con z=1.96 ≈ [0.2366, 0.7634]', () => {
    const { low, high, p } = intervaloWilson(5, 10);
    expect(p).toBe(0.5);
    expect(low).toBeCloseTo(0.2366, 3);
    expect(high).toBeCloseTo(0.7634, 3);
  });

  it('1 de 1 no da 100 % firme: el límite inferior queda lejos de 1', () => {
    const { low, high } = intervaloWilson(1, 1);
    expect(high).toBeLessThanOrEqual(1);
    expect(low).toBeLessThan(0.3);
  });

  it('el intervalo se estrecha al crecer n con la misma proporción', () => {
    const chico = intervaloWilson(2, 4);
    const grande = intervaloWilson(20, 40);
    expect(grande.high - grande.low).toBeLessThan(chico.high - chico.low);
  });

  it('exitos fuera de rango devuelve null', () => {
    expect(intervaloWilson(5, 3)).toBeNull();
    expect(intervaloWilson(-1, 3)).toBeNull();
  });
});
