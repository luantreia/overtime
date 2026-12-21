import { acumularHistorial } from '../../src/utils/historialRating.js';

describe('acumularHistorial', () => {
  test('deltas +10, -5, +20 desde 1500 llegan a 1525', () => {
    const r = acumularHistorial([
      { fecha: '2026-01-01', delta: 10 },
      { fecha: '2026-01-02', delta: -5 },
      { fecha: '2026-01-03', delta: 20 },
    ]);
    expect(r.map(x => x.ratingAcumulado)).toEqual([1510, 1505, 1525]);
    expect(r[r.length - 1].ratingAcumulado).toBe(1525);
  });

  test('ordena por fecha aunque lleguen desordenados', () => {
    const r = acumularHistorial([
      { fecha: '2026-02-01', delta: 1 },
      { fecha: '2026-01-01', delta: 2 },
    ]);
    expect(r.map(x => x.delta)).toEqual([2, 1]);
  });

  test('sin entradas devuelve lista vacía', () => {
    expect(acumularHistorial([])).toEqual([]);
  });
});
