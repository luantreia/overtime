// tests/unit/vinculoJugadorCreacion.test.js
import { describe, it, expect } from '@jest/globals';
import {
  normalizarNombre,
  datosJugadorDesdeSolicitud,
  construirJugadorDesdeSolicitud,
  hayDuplicadoPendiente,
} from '../../src/utils/vinculoJugadorCreacion.js';

describe('vinculoJugadorCreacion', () => {
  describe('normalizarNombre', () => {
    it('ignora mayúsculas, tildes y espacios sobrantes', () => {
      expect(normalizarNombre('  Águila   Roja ')).toBe('aguila roja');
    });

    it('devuelve cadena vacía para valores ausentes', () => {
      expect(normalizarNombre(undefined)).toBe('');
      expect(normalizarNombre(null)).toBe('');
    });
  });

  describe('datosJugadorDesdeSolicitud', () => {
    it('descarta los campos que decide el servidor (no se puede inyectar userId)', () => {
      const limpio = datosJugadorDesdeSolicitud({
        nombre: 'Ana',
        userId: 'otro-usuario',
        perfilReclamado: true,
        creadoPor: 'otro',
        administradores: ['otro'],
        activo: false,
        verificado: true,
      });
      expect(limpio).toEqual({ nombre: 'Ana' });
    });

    it('no modifica el objeto original', () => {
      const original = { nombre: 'Ana', userId: 'x' };
      datosJugadorDesdeSolicitud(original);
      expect(original.userId).toBe('x');
    });

    it('tolera datosPropuestos ausentes', () => {
      expect(datosJugadorDesdeSolicitud(undefined)).toEqual({});
    });
  });

  describe('construirJugadorDesdeSolicitud', () => {
    const creador = 'uid-creador';

    it('vincula la ficha al creador si todavía no tiene una propia', () => {
      const datos = construirJugadorDesdeSolicitud({
        datosPropuestos: { nombre: 'Ana', fechaNacimiento: '1999-01-01' },
        creadoPor: creador,
        creadorYaTienePerfil: false,
      });
      expect(datos.userId).toBe(creador);
      expect(datos.perfilReclamado).toBe(true);
      expect(datos.creadoPor).toBe(creador);
      expect(datos.administradores).toEqual([creador]);
      expect(datos.activo).toBe(true);
      expect(datos.nombre).toBe('Ana');
    });

    it('si el creador ya tiene perfil, crea la ficha sin dueño y lo deja como admin', () => {
      const datos = construirJugadorDesdeSolicitud({
        datosPropuestos: { nombre: 'Ana' },
        creadoPor: creador,
        creadorYaTienePerfil: true,
      });
      expect(datos.userId).toBeNull();
      expect(datos.perfilReclamado).toBe(false);
      expect(datos.administradores).toEqual([creador]);
    });

    it('ignora un userId inyectado en datosPropuestos', () => {
      const datos = construirJugadorDesdeSolicitud({
        datosPropuestos: { nombre: 'Ana', userId: 'ajeno', perfilReclamado: true },
        creadoPor: creador,
        creadorYaTienePerfil: true,
      });
      expect(datos.userId).toBeNull();
      expect(datos.perfilReclamado).toBe(false);
    });
  });

  describe('hayDuplicadoPendiente', () => {
    const pendientes = [{ datosPropuestos: { nombre: 'Juan Pérez' } }];

    it('detecta el mismo nombre con distinta capitalización y tildes', () => {
      expect(hayDuplicadoPendiente(pendientes, 'juan  perez')).toBe(true);
    });

    it('no marca duplicado para un nombre distinto', () => {
      expect(hayDuplicadoPendiente(pendientes, 'Juan Pablo')).toBe(false);
    });

    it('no marca duplicado sin nombre', () => {
      expect(hayDuplicadoPendiente(pendientes, '')).toBe(false);
      expect(hayDuplicadoPendiente(pendientes, undefined)).toBe(false);
    });

    it('sin pendientes no hay duplicado', () => {
      expect(hayDuplicadoPendiente([], 'Juan Pérez')).toBe(false);
    });
  });
});
