// tests/unit/avisosPuros.test.js
import { describe, it, expect } from '@jest/globals';
import {
  destinatariosUnicos,
  adminsDeEquipo,
  appParaSolicitud,
  destinatariosPorApp,
  textoEntrenamientoCambiado,
  textoRespuestaEntrenamiento,
  textoSolicitudResuelta,
} from '../../src/utils/avisosPuros.js';

describe('avisosPuros', () => {
  describe('destinatariosUnicos', () => {
    it('deduplica, ignora vacíos y normaliza a string', () => {
      expect(destinatariosUnicos(['a', 'a', '', null, undefined, ' b '])).toEqual(['a', 'b']);
    });

    it('excluye al que dispara el aviso', () => {
      expect(destinatariosUnicos(['a', 'b', 'c'], ['b'])).toEqual(['a', 'c']);
    });

    it('tolera listas ausentes', () => {
      expect(destinatariosUnicos(undefined)).toEqual([]);
      expect(destinatariosUnicos(['a'], undefined)).toEqual(['a']);
    });
  });

  describe('adminsDeEquipo', () => {
    const equipo = { creadoPor: 'dt', administradores: ['admin1', 'dt'] };

    it('incluye creador y administradores sin repetir', () => {
      expect(adminsDeEquipo(equipo, [])).toEqual(['dt', 'admin1']);
    });

    it('suma miembros activos con permiso de entrenamientos', () => {
      const miembros = [
        { usuarioId: 'entrenador1', rol: 'entrenador', permisos: [], estado: 'activo' },
        { usuarioId: 'jugador1', rol: 'jugador', permisos: [], estado: 'activo' },
      ];
      const uids = adminsDeEquipo(equipo, miembros);
      expect(uids).toContain('entrenador1');
      expect(uids).not.toContain('jugador1');
    });

    it('ignora miembros dados de baja aunque tengan el rol', () => {
      const miembros = [{ usuarioId: 'ex', rol: 'entrenador', permisos: [], estado: 'baja' }];
      expect(adminsDeEquipo(equipo, miembros)).not.toContain('ex');
    });
  });

  describe('appParaSolicitud', () => {
    it('manda las de jugador a Manager y el resto a DT', () => {
      expect(appParaSolicitud('jugador-equipo-crear')).toBe('manager');
      expect(appParaSolicitud('usuario-crear-equipo')).toBe('dt');
      expect(appParaSolicitud(undefined)).toBe('dt');
    });
  });

  it('cada persona recibe un solo aviso, en el panel donde lo resuelve', () => {
    expect(destinatariosPorApp('jugador-temporada-crear', { competencia: ['a', 'b'], equipo: ['b', 'c'] })).toEqual({ dt: ['b', 'c'], organizaciones: ['a'] });
    expect(destinatariosPorApp('jugador-claim', { global: ['z'] })).toEqual({ manager: ['z'] });
  });

  describe('textos', () => {
    const fecha = new Date('2027-03-05T22:00:00Z');

    it('distingue cancelación de cambio de fecha', () => {
      expect(textoEntrenamientoCambiado({ fecha, cancelado: true }).titulo).toMatch(/cancelado/i);
      expect(textoEntrenamientoCambiado({ fecha, cancelado: false }).titulo).toMatch(/cambi/i);
    });

    it('no_voy incluye el motivo cuando lo hay', () => {
      const t = textoRespuestaEntrenamiento({ jugador: 'Ana', respuesta: 'no_voy', fecha, motivo: 'trabajo' });
      expect(t.titulo).toMatch(/no va/i);
      expect(t.mensaje).toContain('trabajo');
    });

    it('la resolución de solicitud cambia según aprobación o rechazo', () => {
      expect(textoSolicitudResuelta('aceptado').titulo).toMatch(/aprobad/i);
      expect(textoSolicitudResuelta('rechazado', 'falta foto').mensaje).toContain('falta foto');
    });
  });
});
