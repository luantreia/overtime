import { generarDobleEliminacion } from '../../src/utils/generarDobleEliminacion.js';
import { generarFixturePorTipo } from '../../src/utils/generadorFixturePorTipo.js';

// Participantes con seed y equipo, con la forma que espera el generador
const crearParticipantes = (n) =>
  Array.from({ length: n }, (_, i) => ({
    _id: `pf${i + 1}`,
    seed: i + 1,
    participacionTemporada: { equipo: { _id: `eq${i + 1}` } },
  }));

const datosBase = { competencia: 'c1', temporada: 't1', fase: 'f1', estado: 'programado', categoria: 'Masculino', modalidad: 'Foam', fecha: new Date('2027-01-01') };
const faseDoble = { tipo: 'playoff', configuracion: { playoff: { formato: 'doble_eliminacion' } } };

const llave = (partidos, nombre) => partidos.filter(p => p.llave === nombre);
const existe = (partidos, enl) =>
  partidos.some(p => p.llave === enl.llave && p.ronda === enl.ronda && p.posicionBracket === enl.posicion);

describe('generarDobleEliminacion: cantidad de partidos', () => {
  test.each([
    [4, 7],
    [8, 15],
    [16, 31],
  ])('%i participantes generan %i partidos (2N-1 con reset)', (n, total) => {
    const partidos = generarDobleEliminacion(crearParticipantes(n), datosBase, faseDoble);
    expect(partidos).toHaveLength(total);
  });

  test('N=8: 7 de ganadores, 6 de perdedores y 2 de gran final (una condicional)', () => {
    const partidos = generarDobleEliminacion(crearParticipantes(8), datosBase, faseDoble);
    expect(llave(partidos, 'ganadores')).toHaveLength(7);
    expect(llave(partidos, 'perdedores')).toHaveLength(6);
    const gf = llave(partidos, 'gran_final');
    expect(gf).toHaveLength(2);
    expect(gf.find(p => p.ronda === 1).condicional).toBe(false);
    expect(gf.find(p => p.ronda === 2).condicional).toBe(true);
  });

  test('2 participantes: 1 de ganadores, 0 de perdedores (el perdedor va directo a la final), 2 de gran final', () => {
    const partidos = generarDobleEliminacion(crearParticipantes(2), datosBase, faseDoble);
    expect(llave(partidos, 'ganadores')).toHaveLength(1);
    expect(llave(partidos, 'perdedores')).toHaveLength(0);
    expect(llave(partidos, 'gran_final')).toHaveLength(2);
  });

  test('menos de 2 participantes no genera nada', () => {
    expect(generarDobleEliminacion(crearParticipantes(1), datosBase, faseDoble)).toEqual([]);
  });
});

describe('generarDobleEliminacion: primera ronda', () => {
  test('N=8 cruza 1vs8, 4vs5, 2vs7, 3vs6 (orden de bracket profesional)', () => {
    const partidos = generarDobleEliminacion(crearParticipantes(8), datosBase, faseDoble);
    const r1 = llave(partidos, 'ganadores').filter(p => p.ronda === 1);
    const cruces = r1.map(p => [p.equipoLocal, p.equipoVisitante]);
    expect(cruces).toEqual([
      ['eq1', 'eq8'],
      ['eq4', 'eq5'],
      ['eq2', 'eq7'],
      ['eq3', 'eq6'],
    ]);
  });

  test('5 participantes: sólo se juega 4vs5 y los otros tres entran directo en la segunda ronda', () => {
    const partidos = generarDobleEliminacion(crearParticipantes(5), datosBase, faseDoble);
    const r1 = llave(partidos, 'ganadores').filter(p => p.ronda === 1);
    expect(r1.map(p => [p.equipoLocal, p.equipoVisitante])).toEqual([['eq4', 'eq5']]);
    const r2 = llave(partidos, 'ganadores').filter(p => p.ronda === 2);
    expect(r2.map(p => [p.equipoLocal, p.equipoVisitante])).toEqual([['eq1', null], ['eq2', 'eq3']]);
    expect(partidos.every(p => p.estado === 'programado')).toBe(true);
  });
});

describe('generarDobleEliminacion: perdedor de ganadores pasa a perdedores', () => {
  test('perdedor de ganadores R1 cae a perdedores R1, dos partidos por cada uno', () => {
    const partidos = generarDobleEliminacion(crearParticipantes(8), datosBase, faseDoble);
    const r1 = llave(partidos, 'ganadores').filter(p => p.ronda === 1);
    r1.forEach(p => {
      expect(p.avanzaPerdedorA.llave).toBe('perdedores');
      expect(p.avanzaPerdedorA.ronda).toBe(1);
      expect(p.avanzaPerdedorA.posicion).toBe(Math.floor(p.posicionBracket / 2));
    });
  });

  test('perdedor de ganadores R2 entra a perdedores ronda 2 (drop-in)', () => {
    const partidos = generarDobleEliminacion(crearParticipantes(8), datosBase, faseDoble);
    const r2 = llave(partidos, 'ganadores').filter(p => p.ronda === 2);
    r2.forEach(p => {
      expect(p.avanzaPerdedorA).toMatchObject({ llave: 'perdedores', ronda: 2, posicion: p.posicionBracket });
    });
  });

  test('la final de ganadores manda a su ganador a gran final y a su perdedor a perdedores (último drop-in)', () => {
    const partidos = generarDobleEliminacion(crearParticipantes(8), datosBase, faseDoble);
    const finalGanadores = llave(partidos, 'ganadores').find(p => p.ronda === 3);
    expect(finalGanadores.avanzaGanadorA).toMatchObject({ llave: 'gran_final', ronda: 1, slot: 'local' });
    expect(finalGanadores.avanzaPerdedorA).toMatchObject({ llave: 'perdedores', ronda: 4 });
  });

  test('todo enlace apunta a un partido que existe en la llave', () => {
    for (const n of [4, 5, 8, 16]) {
      const partidos = generarDobleEliminacion(crearParticipantes(n), datosBase, faseDoble);
      partidos.forEach(p => {
        ['avanzaGanadorA', 'avanzaPerdedorA'].forEach(k => {
          if (p[k]) expect({ n, enlace: p[k], ok: existe(partidos, p[k]) }).toEqual({ n, enlace: p[k], ok: true });
        });
      });
    }
  });
});

describe('la llave cierra con cualquier cantidad de equipos', () => {
  const cantidades = Array.from({ length: 39 }, (_, i) => i + 2);
  const revisar = (partidos, n) => {
    const entradas = new Map(partidos.map((p) => [String(p._id), [p.equipoLocal, p.equipoVisitante].filter(Boolean).length]));
    const lugares = new Set();
    partidos.forEach((p) => [p.avanzaGanadorA, p.avanzaPerdedorA].filter(Boolean).forEach((e) => {
      const destino = partidos.find((q) => String(q._id) === String(e.partido));
      expect(destino).toBeDefined();
      // Nadie avanza a un lugar ya ocupado.
      expect(e.slot === 'local' ? destino.equipoLocal : destino.equipoVisitante).toBeNull();
      const lugar = `${e.partido}/${e.slot}`;
      expect(lugares.has(lugar)).toBe(false);
      lugares.add(lugar);
      entradas.set(String(e.partido), entradas.get(String(e.partido)) + 1);
    }));
    partidos.filter((p) => !p.condicional).forEach((p) => expect({ n, entran: entradas.get(String(p._id)) }).toEqual({ n, entran: 2 }));
    expect(new Set(partidos.flatMap((p) => [p.equipoLocal, p.equipoVisitante]).filter(Boolean)).size).toBe(n);
  };

  test('eliminación simple: n-1 partidos, y uno más con tercer puesto (desde 4 equipos)', () => {
    for (const n of cantidades) {
      const simple = generarFixturePorTipo({ tipo: 'playoff' }, crearParticipantes(n), datosBase);
      expect(simple).toHaveLength(n - 1);
      revisar(simple, n);
      const conTercero = generarFixturePorTipo({ tipo: 'playoff', configuracion: { playoff: { tercerPuesto: true } } }, crearParticipantes(n), datosBase);
      expect(conTercero).toHaveLength(n < 4 ? n - 1 : n);
      revisar(conTercero, n);
    }
  });

  test('doble eliminación: 2n-2 partidos más el desempate', () => {
    for (const n of cantidades) {
      const partidos = generarDobleEliminacion(crearParticipantes(n), datosBase, faseDoble);
      expect(partidos).toHaveLength(2 * n - 1);
      revisar(partidos, n);
    }
  });
});

describe('generarFixturePorTipo: despacho por formato', () => {
  test('playoff con formato doble_eliminacion usa el generador de doble eliminación', () => {
    const partidos = generarFixturePorTipo(faseDoble, crearParticipantes(8), datosBase);
    expect(partidos).toHaveLength(15);
    expect(partidos.some(p => p.llave === 'perdedores')).toBe(true);
  });

  test('playoff sin formato sigue siendo eliminación directa (sin llave de perdedores)', () => {
    const partidos = generarFixturePorTipo({ tipo: 'playoff', configuracion: { playoff: { formato: 'simple' } } }, crearParticipantes(8), datosBase);
    expect(partidos.some(p => p.llave === 'perdedores')).toBe(false);
    expect(partidos).toHaveLength(7);
  });
});
