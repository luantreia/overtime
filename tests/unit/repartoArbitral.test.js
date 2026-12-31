import { describe, expect, it } from '@jest/globals';
import { repartirEquipos } from '../../src/utils/repartoArbitral.js';

const REGLA = [
  { puestos: [{ rol: 'arbitro_linea', cantidad: 2 }, { rol: 'cronometrista', cantidad: 1 }] },
  { puestos: [{ rol: 'arbitro_linea', cantidad: 2 }, { rol: 'mesa', cantidad: 1 }] },
];
const p = (_id, equipoLocal, equipoVisitante, fecha, fechaConfirmada = true) => ({ _id, equipoLocal, equipoVisitante, fecha: new Date(fecha), fechaConfirmada });

describe('repartirEquipos', () => {
  it('en una liga todos contra todos nadie arbitra lo que juega y la carga queda pareja', () => {
    const equipos = ['a', 'b', 'c', 'd', 'e', 'f'];
    const partidos = equipos.flatMap((x, i) => equipos.slice(i + 1).map((y) => p(`${x}${y}`, x, y, '2027-03-01T00:00:00Z', false)));
    for (let vez = 0; vez < 30; vez += 1) {
      const { elegidos, sinCubrir } = repartirEquipos({ partidos, equipos, regla: REGLA });
      expect(sinCubrir).toEqual([]);
      expect(elegidos).toHaveLength(30);
      for (const { partido, equipo } of elegidos) expect([partido.equipoLocal, partido.equipoVisitante]).not.toContain(equipo);
      for (const q of partidos) expect(new Set(elegidos.filter((x) => x.partido === q).map((x) => x.equipo)).size).toBe(2);
      const cuantos = equipos.map((e) => elegidos.filter((x) => x.equipo === e).length);
      expect(Math.max(...cuantos) - Math.min(...cuantos)).toBeLessThanOrEqual(2);
    }
  });

  it('no elige a quien juega o arbitra otra cosa a esa hora, y prefiere a quien ya va ese día', () => {
    const partido = p('x', 'a', 'b', '2027-03-06T18:00:00Z');
    const agenda = [p('y', 'c', 'z', '2027-03-06T18:30:00Z'), p('w', 'd', 'z', '2027-03-06T20:00:00Z')];
    const base = { partidos: [partido], equipos: ['a', 'b', 'c', 'd', 'e'], regla: REGLA.slice(0, 1), agenda };
    expect(repartirEquipos(base).elegidos[0].equipo).toBe('d');
    // `d` ya arbitra a esa hora: queda `e`, aunque ese día no juegue.
    const yaDesignados = [{ equipo: 'd', partido: p('v', 'q', 'r', '2027-03-06T18:15:00Z'), personas: 3 }];
    expect(repartirEquipos({ ...base, yaDesignados }).elegidos[0].equipo).toBe('e');
  });

  it('entre sedes: evita que viajen o se dividan, pero lo usa si no queda otro', () => {
    const en = (sede, categoria, q) => ({ ...q, sede, categoria });
    const partido = en('L', 'Masculino', p('x', 'a', 'b', '2027-03-06T18:00:00Z'));
    const elegir = (equipos, agenda) => repartirEquipos({ partidos: [partido], equipos, regla: REGLA.slice(0, 1), agenda }).elegidos[0]?.equipo;
    const viaja = en('M', 'Masculino', p('m', 'c', 'z', '2027-03-06T21:00:00Z'));
    const enEsta = en('L', 'Masculino', p('l', 'd', 'z', '2027-03-06T21:00:00Z'));
    const suFemenino = (e) => en('M', 'Femenino', p('f', e, 'z', '2027-03-06T18:00:00Z'));
    expect(elegir(['c', 'd'], [viaja, enEsta])).toBe('d');
    expect(elegir(['c'], [viaja])).toBe('c');
    // Juega el femenino en la otra sede a esa hora: la gente del masculino está libre.
    expect(elegir(['c', 'd'], [suFemenino('c'), enEsta])).toBe('d');
    expect(elegir(['c'], [suFemenino('c')])).toBe('c');
    expect(elegir(['c'], [{ ...suFemenino('c'), categoria: 'Mixto' }])).toBeUndefined();
  });

  it('si no alcanzan los equipos, lo dice', () => {
    const partido = p('x', 'a', 'b', '2027-03-06T18:00:00Z');
    const r = repartirEquipos({ partidos: [partido], equipos: ['a', 'b', 'c'], regla: REGLA });
    expect(r.elegidos).toHaveLength(1);
    expect(r.sinCubrir).toEqual([partido]);
  });
});
