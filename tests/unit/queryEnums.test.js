import { enumInvalido } from '../../src/validators/queryEnums.js';

const validos = ['programado', 'en_juego', 'finalizado', 'suspendido', 'cancelado'];

describe('enumInvalido', () => {
  test('ausente o vacío no es error', () => {
    expect(enumInvalido(undefined, validos)).toBeNull();
    expect(enumInvalido('', validos)).toBeNull();
  });
  test('valor válido no es error', () => {
    expect(enumInvalido('programado', validos)).toBeNull();
    expect(enumInvalido(['programado', 'en_juego'], validos)).toBeNull();
  });
  test('valor fantasma es error con valores válidos en detalle', () => {
    expect(enumInvalido('proximamente', validos)).toEqual({ invalidos: ['proximamente'], valoresValidos: validos });
    expect(enumInvalido(['programado', 'en_curso'], validos).invalidos).toEqual(['en_curso']);
  });
});
