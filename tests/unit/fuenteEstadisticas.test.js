import { describe, it, expect } from '@jest/globals';
import { resolverFuentePartido } from '../../src/services/fuenteEstadisticasService.js';

/**
 * Regla única de fuente por partido (oficial o planilla propia). Un partido nunca suma las dos:
 * si lo hiciera, el mismo jugador contaría dos veces.
 */
describe('resolverFuentePartido', () => {
  it('sin datos en ninguna fuente no hay fuente', () => {
    expect(resolverFuentePartido({ hayOficial: false, hayPlanilla: false })).toBeNull();
  });

  it('sólo oficial → oficial, ignore la preferencia', () => {
    expect(resolverFuentePartido({ hayOficial: true, hayPlanilla: false, fuentePreferida: 'planilla' })).toBe('oficial');
  });

  it('sólo planilla → planilla, aunque la preferencia diga oficial', () => {
    expect(resolverFuentePartido({ hayOficial: false, hayPlanilla: true, fuentePreferida: 'oficial' })).toBe('planilla');
  });

  it('las dos, con preferencia planilla → planilla', () => {
    expect(resolverFuentePartido({ hayOficial: true, hayPlanilla: true, fuentePreferida: 'planilla' })).toBe('planilla');
  });

  it('las dos, con preferencia oficial → oficial', () => {
    expect(resolverFuentePartido({ hayOficial: true, hayPlanilla: true, fuentePreferida: 'oficial' })).toBe('oficial');
  });

  it('las dos y sin preferencia cargada → oficial (default)', () => {
    expect(resolverFuentePartido({ hayOficial: true, hayPlanilla: true })).toBe('oficial');
    expect(resolverFuentePartido({ hayOficial: true, hayPlanilla: true, fuentePreferida: null })).toBe('oficial');
  });
});
