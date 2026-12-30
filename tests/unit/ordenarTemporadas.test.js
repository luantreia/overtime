import { ordenarTemporadas } from '../../src/utils/ordenarTemporadas.js';

const nombres = (temporadas) => ordenarTemporadas(temporadas).map((t) => t.nombre);

describe('ordenarTemporadas', () => {
  test('ordena por fecha de inicio aunque se hayan cargado en otro orden', () => {
    expect(nombres([
      { nombre: '2024', fechaInicio: new Date('2024-08-11'), createdAt: new Date('2026-01-01') },
      { nombre: '2026', fechaInicio: new Date('2026-12-05'), createdAt: new Date('2026-01-02') },
      { nombre: '2013', fechaInicio: new Date('2013-09-27'), createdAt: new Date('2026-12-30') },
    ])).toEqual(['2013', '2024', '2026']);
  });

  test('sin fecha de inicio usa la de creación', () => {
    expect(nombres([
      { nombre: 'nueva sin fecha', createdAt: new Date('2027-01-01') },
      { nombre: '2026', fechaInicio: new Date('2026-12-05') },
      { nombre: 'vieja', fechaInicio: null, createdAt: new Date('2025-01-01') },
    ])).toEqual(['vieja', '2026', 'nueva sin fecha']);
  });
});
