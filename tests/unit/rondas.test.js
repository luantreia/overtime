import { generarFixturePorTipo } from '../../src/utils/generadorFixturePorTipo.js';
import { numeroDeFecha, repartirEnFechas } from '../../src/utils/rondas.js';

test.each([2, 3, 4, 5, 6, 7, 8, 11])('con %i equipos: todos los cruces una vez y nadie juega dos veces en una fecha', (n) => {
  const equipos = Array.from({ length: n }, (_, i) => i);
  const cruces = repartirEnFechas(equipos);
  expect(cruces).toHaveLength((n * (n - 1)) / 2);
  expect(new Set(cruces.map(([a, b]) => [a, b].sort((x, y) => x - y).join('-'))).size).toBe(cruces.length);
  const fechas = new Map();
  cruces.forEach(([a, b, f]) => fechas.set(f, [...(fechas.get(f) ?? []), a, b]));
  expect(fechas.size).toBe(n % 2 ? n : n - 1);
  fechas.forEach((juegan) => expect(new Set(juegan).size).toBe(juegan.length));
  equipos.forEach((e) => {
    const local = cruces.filter(([a]) => a === e).length;
    expect(Math.abs(local - (n - 1 - local))).toBeLessThanOrEqual(2);
  });
});

test('liga y grupos salen con su fecha; cada división y cada grupo arranca en la 1', () => {
  const pf = (id, extra) => ({ _id: `pf${id}`, participacionTemporada: { equipo: { _id: id } }, ...extra });
  const liga = generarFixturePorTipo({ tipo: 'liga' }, [...'ABCD'].map((e) => pf(e, { division: 'A' })).concat([...'EFG'].map((e) => pf(e, { division: 'B' }))), {});
  expect(liga.filter((p) => p.division === 'A').map((p) => p.jornada)).toEqual(['Fecha 1', 'Fecha 1', 'Fecha 2', 'Fecha 2', 'Fecha 3', 'Fecha 3']);
  expect(liga.filter((p) => p.division === 'B').map((p) => p.jornada)).toEqual(['Fecha 1', 'Fecha 2', 'Fecha 3']);
  const grupos = generarFixturePorTipo({ tipo: 'grupo' }, [...'ABCD'].map((e) => pf(e, { grupo: 'Z' })), {});
  expect(grupos).toHaveLength(6);
  expect(grupos[0]).toMatchObject({ grupo: 'Z', jornada: 'Fecha 1' });
});

test('lee el número de las fechas nuevas y de las importadas', () => {
  expect(['Fecha 3', '5ª Fecha', '3º Fecha (fecha a confirmar)', 'fecha a confirmar', 'Semifinal', null].map(numeroDeFecha)).toEqual([3, 5, 3, null, null, null]);
});
