import { componentesConexas } from '../../src/utils/componentesConexas.js';

describe('componentesConexas', () => {
  test('4 nodos con 2 aristas dan 2 componentes', () => {
    const r = componentesConexas(['A', 'B', 'C', 'D'], [['A', 'B'], ['C', 'D']]);
    expect(r).toHaveLength(2);
    expect(r.map(c => c.sort())).toEqual(expect.arrayContaining([['A', 'B'], ['C', 'D']]));
  });

  test('liga completa (round-robin) es una sola componente', () => {
    const nodos = ['A', 'B', 'C', 'D'];
    const aristas = [];
    for (let i = 0; i < nodos.length; i++) for (let j = i + 1; j < nodos.length; j++) aristas.push([nodos[i], nodos[j]]);
    expect(componentesConexas(nodos, aristas)).toHaveLength(1);
  });

  test('nodo sin aristas es componente propia', () => {
    expect(componentesConexas(['A', 'B', 'C'], [['A', 'B']])).toHaveLength(2);
  });

  test('arista con nodo desconocido se ignora', () => {
    expect(componentesConexas(['A', 'B'], [['A', 'Z']])).toHaveLength(2);
  });

  test('sin nodos no hay componentes', () => {
    expect(componentesConexas([], [])).toEqual([]);
  });
});
