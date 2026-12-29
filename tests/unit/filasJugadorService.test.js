import { describe, it, expect } from '@jest/globals';
import { tieneDatos } from '../../src/services/filasJugadorService.js';
import { nombreDeEquipo, nombrePartidoDesde, tieneFechaConfirmada } from '../../src/utils/nombresPartido.js';

describe('tieneDatos', () => {
  it('una suma en cero no es un dato', () => {
    expect(tieneDatos({ throws: 0, hits: 0, outs: 0, catches: 0 })).toBe(false);
    expect(tieneDatos(undefined)).toBe(false);
  });
  it('alcanza con un solo número distinto de cero', () => {
    expect(tieneDatos({ throws: 0, hits: 0, outs: 0, catches: 1 })).toBe(true);
  });
});

describe('nombreDeEquipo', () => {
  it('usa el equipo directo cuando está poblado', () => {
    expect(nombreDeEquipo({ equipoLocal: { nombre: 'Halcones' } }, 'local')).toBe('Halcones');
  });
  it('cae a la participación de fase si el equipo directo falta (partidos de fase)', () => {
    const partido = {
      equipoLocal: null,
      participacionFaseLocal: { participacionTemporada: { equipo: { nombre: 'Tigres' } } },
    };
    expect(nombreDeEquipo(partido, 'local')).toBe('Tigres');
  });
  it('devuelve null si no hay ningún camino al nombre', () => {
    expect(nombreDeEquipo({}, 'visitante')).toBeNull();
  });
});

describe('nombrePartidoDesde', () => {
  it('prefiere el nombre guardado del partido', () => {
    expect(nombrePartidoDesde({ nombrePartido: 'Final', equipoLocal: { nombre: 'A' }, equipoVisitante: { nombre: 'B' } })).toBe('Final');
  });
  it('arma "Local vs Visitante" con los nombres reales, también desde la fase', () => {
    const partido = {
      equipoLocal: null,
      equipoVisitante: { nombre: 'Lobos' },
      participacionFaseLocal: { participacionTemporada: { equipo: { nombre: 'Osos' } } },
    };
    expect(nombrePartidoDesde(partido)).toBe('Osos vs Lobos');
  });
  it('el nombre de relleno guardado no tapa a los equipos reales', () => {
    const equipos = { equipoLocal: { nombre: 'Osos' }, equipoVisitante: { nombre: 'Lobos' } };
    for (const nombrePartido of ['Local vs Visitante - Mixto - Foam', 'Liga - Local vs Visitante', 'Osos vs Visitante - Mixto - Foam']) {
      expect(nombrePartidoDesde({ nombrePartido, ...equipos })).toBe('Osos vs Lobos');
    }
    expect(nombrePartidoDesde({ nombrePartido: 'Local vs Visitante - Mixto - Foam' })).toBeNull();
  });
  it('sin nombres devuelve null y no el texto genérico', () => {
    expect(nombrePartidoDesde({ equipoLocal: null, equipoVisitante: null })).toBeNull();
  });
});
