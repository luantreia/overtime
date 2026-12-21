import { roomRegistry, ultimoMarcador, MARCADOR_TTL_MS, limpiarRegistros } from '../../src/services/roomRegistry.js';

describe('roomRegistry.limpiarRegistros', () => {
  beforeEach(() => {
    roomRegistry.clear();
    ultimoMarcador.clear();
  });

  test('borra sala vacía sin partido asignado', () => {
    roomRegistry.set('a', { matchId: null, label: 'a' });
    limpiarRegistros({ salaTieneSockets: () => false });
    expect(roomRegistry.has('a')).toBe(false);
  });

  test('conserva sala vacía con partido asignado', () => {
    roomRegistry.set('b', { matchId: 'm1', label: 'b' });
    limpiarRegistros({ salaTieneSockets: () => false });
    expect(roomRegistry.has('b')).toBe(true);
  });

  test('conserva sala sin partido si tiene sockets conectados', () => {
    roomRegistry.set('c', { matchId: null, label: 'c' });
    limpiarRegistros({ salaTieneSockets: (id) => id === 'c' });
    expect(roomRegistry.has('c')).toBe(true);
  });

  test('borra marcadores vencidos y conserva los recientes', () => {
    const ahora = Date.now();
    ultimoMarcador.set('viejo', { data: {}, ts: ahora - MARCADOR_TTL_MS - 1 });
    ultimoMarcador.set('nuevo', { data: {}, ts: ahora });
    limpiarRegistros({ ahora, salaTieneSockets: () => true });
    expect(ultimoMarcador.has('viejo')).toBe(false);
    expect(ultimoMarcador.has('nuevo')).toBe(true);
  });
});
