import { generarFixturePorTipo, TipoFaseNoSoportadoError } from '../../src/utils/generadorFixturePorTipo.js';

describe('generarFixturePorTipo: tipos sin generador', () => {
  test.each(['promocion', 'otro'])('tipo %s responde error de dominio 422', (tipo) => {
    let error;
    try {
      generarFixturePorTipo({ tipo }, [], {});
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(TipoFaseNoSoportadoError);
    expect(error.status).toBe(422);
    expect(error.codigo).toBe('TIPO_FASE_NO_SOPORTADO');
    expect(error.tipo).toBe(tipo);
  });
});
