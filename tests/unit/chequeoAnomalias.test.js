import { partidoColgado, rankedFinalizadoSinDeltas, chequearPartidos } from '../../src/utils/reglasAnomalias.js';

const DIA = 24 * 3600e3;
const ahora = Date.parse('2026-12-21T12:00:00Z');

describe('partidoColgado', () => {
  test('en_juego con actividad vieja es colgado', () => {
    expect(partidoColgado({ estado: 'en_juego', updatedAt: ahora - 8 * DIA }, ahora, 7 * DIA)).toBe(true);
  });
  test('en_juego reciente no es colgado', () => {
    expect(partidoColgado({ estado: 'en_juego', updatedAt: ahora - 1000 }, ahora, 7 * DIA)).toBe(false);
  });
  test('otro estado nunca es colgado', () => {
    expect(partidoColgado({ estado: 'finalizado', updatedAt: ahora - 30 * DIA }, ahora, 7 * DIA)).toBe(false);
  });
});

describe('rankedFinalizadoSinDeltas', () => {
  test('ranked finalizado sin deltas se marca', () => {
    expect(rankedFinalizadoSinDeltas({ isRanked: true, estado: 'finalizado', ratingDeltas: [] })).toBe(true);
  });
  test('ranked finalizado con deltas no se marca', () => {
    expect(rankedFinalizadoSinDeltas({ isRanked: true, estado: 'finalizado', ratingDeltas: [{ delta: 3 }] })).toBe(false);
  });
  test('no ranked no se marca', () => {
    expect(rankedFinalizadoSinDeltas({ isRanked: false, estado: 'finalizado', ratingDeltas: [] })).toBe(false);
  });
});

describe('chequearPartidos', () => {
  test('reporta cada anomalía con su regla', () => {
    const r = chequearPartidos(
      [
        { _id: 'a', estado: 'en_juego', updatedAt: ahora - 10 * DIA },
        { _id: 'b', isRanked: true, estado: 'finalizado', ratingDeltas: [] },
        { _id: 'c', estado: 'programado' },
      ],
      { ahoraMs: ahora, umbralColgadoMs: 7 * DIA }
    );
    expect(r.total).toBe(2);
    expect(r.anomalias.map(x => x.regla)).toEqual(['partido_colgado', 'ranked_sin_deltas']);
  });
});
