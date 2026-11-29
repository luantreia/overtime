import { unaPorCamara, ordenesPorCamara } from '../../src/services/videoCatalogoService.js';

describe('partes de una cámara', () => {
  test('la proyección ve sólo la primera parte', () => {
    const filas = [
      { _id: 'p2', orden: 0, parte: 2 },
      { _id: 'p1', orden: 0, parte: 1 },
      { _id: 'c2', orden: 1, parte: null },
    ];
    expect(unaPorCamara(filas).map((f) => f._id)).toEqual(['p1', 'c2']);
  });

  test('las partes comparten orden y las demás cámaras se numeran alrededor', () => {
    const filas = [
      { _id: 'a', orden: 0, parte: null },
      { _id: 'p2', orden: 1, parte: 2 },
      { _id: 'b', orden: 2, parte: null },
      { _id: 'p1', orden: 5, parte: 1 },
    ];
    expect(ordenesPorCamara(filas)).toEqual([
      { _id: 'a', orden: 0 },
      { _id: 'p2', orden: 1 },
      { _id: 'b', orden: 2 },
      { _id: 'p1', orden: 1 },
    ]);
  });

  test('sin partes es 0..n-1', () => {
    expect(ordenesPorCamara([{ _id: 'a', orden: 3 }, { _id: 'b', orden: 7 }]).map((f) => f.orden)).toEqual([0, 1]);
  });
});
