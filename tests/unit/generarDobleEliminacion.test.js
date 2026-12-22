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

  test('con BYE (5 participantes): los partidos sin rival quedan finalizados con 1-0', () => {
    const partidos = generarDobleEliminacion(crearParticipantes(5), datosBase, faseDoble);
    const r1 = llave(partidos, 'ganadores').filter(p => p.ronda === 1);
    expect(r1).toHaveLength(4);
    const byes = r1.filter(p => p.estado === 'finalizado');
    expect(byes).toHaveLength(3);
    byes.forEach(p => expect(p.marcadorLocal + p.marcadorVisitante).toBe(1));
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

describe('generarFixturePorTipo: despacho por formato', () => {
  test('playoff con formato doble_eliminacion usa el generador de doble eliminación', () => {
    const partidos = generarFixturePorTipo(faseDoble, crearParticipantes(8), datosBase);
    expect(partidos).toHaveLength(15);
    expect(partidos.some(p => p.llave === 'perdedores')).toBe(true);
  });

  test('playoff sin formato sigue siendo eliminación directa (sin llave de perdedores)', () => {
    const partidos = generarFixturePorTipo({ tipo: 'playoff', configuracion: { playoff: { formato: 'simple' } } }, crearParticipantes(8), datosBase);
    expect(partidos.some(p => p.llave === 'perdedores')).toBe(false);
    expect(partidos).toHaveLength(4);
  });
});
