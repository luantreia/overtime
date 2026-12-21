import { validarTransicionPartido } from '../../src/utils/transicionesPartido.js';

describe('validarTransicionPartido', () => {
  test('no-op y estados no terminales quedan permitidos', () => {
    expect(validarTransicionPartido('finalizado', 'finalizado')).toBeNull();
    expect(validarTransicionPartido('programado', 'en_juego')).toBeNull();
    expect(validarTransicionPartido('en_juego', 'finalizado')).toBeNull();
    expect(validarTransicionPartido('suspendido', 'en_juego')).toBeNull();
  });
  test('finalizado no se reabre', () => {
    const v = validarTransicionPartido('finalizado', 'en_juego');
    expect(v).toMatchObject({ desde: 'finalizado', hacia: 'en_juego' });
    expect(validarTransicionPartido('finalizado', 'programado')).not.toBeNull();
  });
  test('cancelado es terminal', () => {
    expect(validarTransicionPartido('cancelado', 'programado')).toMatchObject({ desde: 'cancelado' });
    expect(validarTransicionPartido('cancelado', 'finalizado')).not.toBeNull();
  });
  test('sin valor nuevo no hay transición', () => {
    expect(validarTransicionPartido('finalizado', undefined)).toBeNull();
  });
});
