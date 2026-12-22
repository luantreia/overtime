import { describe, it, expect } from '@jest/globals';
import {
    puedeAprobar,
    puedeRechazar,
    filtroBloquePendiente,
    cambioAprobacion,
    cambioRechazo,
    motivoValido,
} from '../../src/utils/transicionesPropuesta.js';

describe('transiciones de PropuestaIngesta', () => {
    it('solo se aprueba o rechaza lo que sigue en propuesta', () => {
        expect(puedeAprobar('propuesta')).toBe(true);
        expect(puedeRechazar('propuesta')).toBe(true);
        for (const estado of ['aprobada', 'rechazada', 'cargada', 'error']) {
            expect(puedeAprobar(estado)).toBe(false);
            expect(puedeRechazar(estado)).toBe(false);
        }
    });

    it('el filtro de bloque incluye solo pendientes', () => {
        expect(filtroBloquePendiente('L1', 'B1')).toEqual({ lote: 'L1', bloque: 'B1', estado: 'propuesta' });
    });

    it('aprobar registra revisor y fecha, sin motivo', () => {
        const ahora = new Date('2026-12-22T10:00:00Z');
        const c = cambioAprobacion({ usuarioId: 'u1', ahora });
        expect(c).toEqual({ estado: 'aprobada', revisadoPor: 'u1', revisadoEn: ahora });
        expect(c).not.toHaveProperty('motivoRechazo');
    });

    it('rechazar guarda el motivo', () => {
        const ahora = new Date();
        expect(cambioRechazo({ usuarioId: 'u1', ahora, motivo: 'duplicado' })).toMatchObject({
            estado: 'rechazada',
            motivoRechazo: 'duplicado',
        });
    });

    it('el motivo es obligatorio y no puede ser solo espacios', () => {
        expect(motivoValido('duplicado')).toBe(true);
        expect(motivoValido('   ')).toBe(false);
        expect(motivoValido('')).toBe(false);
        expect(motivoValido(undefined)).toBe(false);
        expect(motivoValido(42)).toBe(false);
    });
});
