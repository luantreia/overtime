import { describe, it, expect } from '@jest/globals';
import jugadorTemporadaRoutes from '../../src/routes/Jugadores/jugadorTemporada.js';

/**
 * Regresión: GET /temporadas-jugador estaba declarada después de GET /:id. Express tomaba
 * "temporadas-jugador" como id y validarObjectId respondía 400 "ID inválido". La ruta literal
 * tiene que registrarse antes que la paramétrica.
 */
describe('jugador-temporada: orden de rutas', () => {
  const indiceDe = (path) =>
    jugadorTemporadaRoutes.stack.findIndex((capa) => capa.route && capa.route.path === path);

  it('temporadas-jugador se registra antes que /:id', () => {
    const literal = indiceDe('/temporadas-jugador');
    const parametrica = indiceDe('/:id');
    expect(literal).toBeGreaterThanOrEqual(0);
    expect(parametrica).toBeGreaterThanOrEqual(0);
    expect(literal).toBeLessThan(parametrica);
  });
});
