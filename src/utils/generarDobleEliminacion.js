// utils/generarDobleEliminacion.js
//
// Bracket de doble eliminación: llave de ganadores + llave de perdedores + gran final.
//
// Estructura (N = potencia de 2 >= participantes, R = log2(N)):
//  - Ganadores: rondas 1..R. Ronda r tiene N/2^r partidos. Total N-1. El último partido es la final de ganadores.
//  - Perdedores: rondas 1..2(R-1). Rondas impares (L1, L3...) reciben perdedores de ganadores
//    (L1 solo de ganadores R1, pares). Rondas pares reciben "drop-in": perdedor de ganadores R(j)
//    contra ganador de la ronda de perdedores anterior. Total N-2. El último partido es la final de perdedores.
//  - Gran final: ganador de ganadores vs ganador de perdedores. Si gana el de perdedores, hay una
//    segunda final (reset) que se juega solo en ese caso. Total: N-1 + N-2 + 1 + 1 = 2N-1 partidos.
//
// Supuestos a confirmar (regla estándar, no definida en DECISIONES.md):
//  1. El campeón de perdedores fuerza una segunda final solo si gana la primera (reset condicional).
//  2. Partido de reset marcado `condicional: true`: el sistema no lo juega salvo que se dé ese caso.
//  3. Los BYE de la primera ronda de ganadores se marcan finalizados (igual que eliminación directa).
//     Los BYE no se propagan todavía a la llave de perdedores: un partido de perdedores con un solo
//     participante real se juega o se resuelve a mano (pendiente).
//  4. Los partidos de perdedores y de gran final se generan sin equipos (se completan al avanzar).
//
// Los partidos incluyen metadatos de enlace (`llave`, `ronda`, `avanzaGanadorA`, `avanzaPerdedorA`)
// para que el avance de ganadores/perdedores sea explícito. El schema de Partido todavía no
// persiste `llave` ni los enlaces: ver pendientes en el reporte.

import { ordenBracket, ordenarParticipantes, determinarEtapa } from './generarEliminatoria.js';

const enlace = (llave, ronda, posicion, slot) => ({ llave, ronda, posicion, slot });

export function generarDobleEliminacion(participaciones, datosBase, fase) {
  const participantes = ordenarParticipantes(participaciones, fase);
  const n = participantes.length;
  if (n < 2) return [];

  const N = Math.pow(2, Math.ceil(Math.log2(n)));
  const R = Math.log2(N);

  // Primera ronda de ganadores con BYE, en orden de bracket profesional
  const padded = [...participantes];
  while (padded.length < N) padded.push(null);
  const order = ordenBracket(N);

  const partidos = [];
  const base = (extra) => ({ ...datosBase, ...extra });

  // ---- Llave de ganadores ----
  for (let r = 1; r <= R; r++) {
    const cantidad = N / Math.pow(2, r);
    const participantesRonda = N / Math.pow(2, r - 1);
    for (let pos = 0; pos < cantidad; pos++) {
      const partido = base({
        llave: 'ganadores',
        ronda: r,
        posicionBracket: pos,
        etapa: determinarEtapa(participantesRonda),
        condicional: false,
        estado: datosBase.estado,
        marcadorLocal: 0,
        marcadorVisitante: 0,
        equipoLocal: null,
        equipoVisitante: null,
        participacionFaseLocal: null,
        participacionFaseVisitante: null,
      });

      if (r === 1) {
        const local = padded[order[2 * pos]];
        const visitante = padded[order[2 * pos + 1]];
        const isBye = (!local) !== (!visitante);
        Object.assign(partido, {
          equipoLocal: local?.participacionTemporada?.equipo?._id || local?.participacionTemporada?.equipo || null,
          equipoVisitante: visitante?.participacionTemporada?.equipo?._id || visitante?.participacionTemporada?.equipo || null,
          participacionFaseLocal: local?._id || null,
          participacionFaseVisitante: visitante?._id || null,
          estado: isBye ? 'finalizado' : datosBase.estado,
          marcadorLocal: local && !visitante ? 1 : 0,
          marcadorVisitante: !local && visitante ? 1 : 0,
        });
        // Un partido sin ningún participante real no se guarda (no existe en la llave).
        if (!local && !visitante) continue;
      }
      partidos.push(partido);
    }
  }

  // Enlaces de ganadores: ganador va a la ronda siguiente; perdedor a la llave de perdedores.
  // Se calculan después de armar todo para usar la posición final de cada partido.
  for (const p of partidos.filter(x => x.llave === 'ganadores')) {
    if (p.ronda < R) {
      p.avanzaGanadorA = enlace('ganadores', p.ronda + 1, Math.floor(p.posicionBracket / 2), p.posicionBracket % 2 === 0 ? 'local' : 'visitante');
    } else {
      p.avanzaGanadorA = enlace('gran_final', 1, 0, 'local');
    }

    // Perdedor de ganadores
    if (R === 1) {
      p.avanzaPerdedorA = enlace('gran_final', 1, 0, 'visitante');
    } else if (p.ronda === 1) {
      p.avanzaPerdedorA = enlace('perdedores', 1, Math.floor(p.posicionBracket / 2), p.posicionBracket % 2 === 0 ? 'local' : 'visitante');
    } else {
      // Drop-in a la ronda par de perdedores 2(r-1), mismo índice
      p.avanzaPerdedorA = enlace('perdedores', 2 * (p.ronda - 1), p.posicionBracket, 'visitante');
    }
  }

  // ---- Llave de perdedores ----
  // Rondas 1..2(R-1). Con j = ceil(k/2), las rondas L(2j-1) y L(2j) tienen N/2^(j+1) partidos.
  const rondasPerdedores = Math.max(0, 2 * (R - 1));
  for (let k = 1; k <= rondasPerdedores; k++) {
    const j = Math.ceil(k / 2);
    const cantidad = N / Math.pow(2, j + 1);
    for (let pos = 0; pos < cantidad; pos++) {
      partidos.push(base({
        llave: 'perdedores',
        ronda: k,
        posicionBracket: pos,
        etapa: 'otro',
        condicional: false,
        estado: datosBase.estado,
        marcadorLocal: 0,
        marcadorVisitante: 0,
        equipoLocal: null,
        equipoVisitante: null,
        participacionFaseLocal: null,
        participacionFaseVisitante: null,
        avanzaGanadorA: k < rondasPerdedores
          ? (k % 2 === 1
            // impar -> par: mismo índice, recibe drop-in como visitante
            ? enlace('perdedores', k + 1, pos, 'local')
            // par -> impar: se cruzan de a dos
            : enlace('perdedores', k + 1, Math.floor(pos / 2), pos % 2 === 0 ? 'local' : 'visitante'))
          : enlace('gran_final', 1, 0, 'visitante'),
      }));
    }
  }

  // ---- Gran final ----
  const granFinal = base({
    llave: 'gran_final',
    ronda: 1,
    posicionBracket: 0,
    etapa: 'final',
    condicional: false,
    estado: datosBase.estado,
    marcadorLocal: 0,
    marcadorVisitante: 0,
    equipoLocal: null,
    equipoVisitante: null,
    participacionFaseLocal: null,
    participacionFaseVisitante: null,
    avanzaGanadorA: null,
    avanzaPerdedorA: null,
  });
  const reset = base({ ...granFinal, ronda: 2, condicional: true });
  partidos.push(granFinal, reset);

  return partidos;
}
