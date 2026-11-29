import { parsearTitulo, elegirPartido, mismoEquipo } from '../../src/services/deteccionVideoService.js';

const p = (id, local, visitante, etapa = '') => ({ _id: id, etapa, equipoLocal: { nombre: local }, equipoVisitante: { nombre: visitante } });

describe('parsearTitulo', () => {
  test('título típico de WDBF', () => {
    expect(parsearTitulo('Argentina vs Mexico / Foam Women / Dodgeball World Championships 2024')).toMatchObject({
      equipos: ['Argentina', 'Mexico'], material: 'Foam', categoria: 'Femenino', etapa: null, anio: 2024,
    });
  });
  test('ronda, partes y notas', () => {
    expect(parsearTitulo('Australia vs Canada / Bronze Medal - Foam Men / Dodgeball World Championships 2024').etapa).toBe('tercer_puesto');
    expect(parsearTitulo('Hong Kong vs United States / Semi Final - Foam Mixed / Dodgeball World Championships 2024')).toMatchObject({ etapa: 'semifinal', categoria: 'Mixto' });
    expect(parsearTitulo('Canada vs Wales [Part 2] Foam Men / Dodgeball World Championships 2024')).toMatchObject({ equipos: ['Canada', 'Wales'], parte: 2, material: 'Foam', categoria: 'Masculino' });
    expect(parsearTitulo('Germany vs New Zealand (beginning missing) Foam Mixed / Dodgeball World Championships 2024')).toMatchObject({ equipos: ['Germany', 'New Zealand'], nota: 'beginning missing' });
  });
  test('variantes mal escritas', () => {
    expect(parsearTitulo('Austria vs Canada / Cloth Mens / Dodgeball World Championships 2024').categoria).toBe('Masculino');
    expect(parsearTitulo('Canada vs Netherlands   Cloth Men   Dodgeball World Championships 2024')).toMatchObject({ equipos: ['Canada', 'Netherlands'], material: 'Cloth' });
    // "Mixed Women" no tiene material: no se adivina la categoría.
    expect(parsearTitulo('Canada vs Chile / Mixed Women / Dodgeball World Championships 2024')).toMatchObject({ material: null, categoria: null });
  });
});

describe('mismoEquipo', () => {
  test('alias inglés → castellano, sin acentos', () => {
    expect(mismoEquipo('Republica Checa', 'Czechia')).toBe(true);
    expect(mismoEquipo('España', 'Spain')).toBe(true);
    expect(mismoEquipo('USA', 'United States')).toBe(true);
    expect(mismoEquipo('Colombia', 'Columbia')).toBe(true);
  });
  test('Ireland no es Irlanda del Norte', () => {
    expect(mismoEquipo('Irlanda del Norte', 'Ireland')).toBe(false);
  });
});

describe('elegirPartido', () => {
  const parse = parsearTitulo('Canada vs Italy / Foam Women / Dodgeball World Championships 2024');
  test('un candidato, en cualquier orden de local/visitante', () => {
    expect(elegirPartido(parse, [p('1', 'Italia', 'Canada'), p('2', 'Italia', 'USA')])).toMatchObject({ estado: 'partido', partidos: [{ _id: '1' }] });
  });
  test('grupo y revancha en playoff: ambiguo, salvo que uno ya tenga video', () => {
    const ps = [p('1', 'Canada', 'Italia'), p('2', 'Canada', 'Italia', 'cuartos')];
    expect(elegirPartido(parse, ps).estado).toBe('ambiguo');
    const r = elegirPartido(parse, ps, { conVideo: new Set(['1']) });
    expect(r.estado).toBe('partido');
    expect(r.partidos[0]._id).toBe('2'); // el otro queda como alternativa
  });
  test('la ronda del título desempata', () => {
    const semi = parsearTitulo('Canada vs Italy / Semi Final - Foam Women / Dodgeball World Championships 2024');
    expect(elegirPartido(semi, [p('1', 'Canada', 'Italia'), p('2', 'Canada', 'Italia', 'semifinal')])).toMatchObject({ estado: 'partido', partidos: [{ _id: '2' }] });
  });
  test('sin partido', () => {
    expect(elegirPartido(parse, [p('1', 'Canada', 'USA')]).estado).toBe('sinPartido');
  });
});
