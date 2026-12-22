// utils/generarEliminatoria.js
import { shuffleArray } from './helpers.js';

// Orden de emparejamiento profesional (1 vs N, 2 vs N-1, ...). Para size 8: [0, 7, 3, 4, 1, 6, 2, 5].
// Los pares consecutivos (order[0]-order[1], order[2]-order[3], ...) son los partidos de la primera ronda.
export function ordenBracket(size) {
  let order = [0, 1];
  for (let i = 2; i <= Math.log2(size); i++) {
    const nextOrder = [];
    const currentSize = Math.pow(2, i);
    for (let j = 0; j < order.length; j++) {
      nextOrder.push(order[j]);
      nextOrder.push(currentSize - 1 - order[j]);
    }
    order = nextOrder;
  }
  return order;
}

// Ordena participantes: primero los que tienen seed (por seed), después el resto (barajado si la fase lo pide).
export function ordenarParticipantes(participaciones, fase) {
  const conSeed = participaciones.filter(p => typeof p.seed === 'number').sort((a, b) => a.seed - b.seed);
  const sinSeed = participaciones.filter(p => typeof p.seed !== 'number');

  if (fase.shuffleParticipantes) {
    shuffleArray(sinSeed);
  }

  return [...conSeed, ...sinSeed];
}

export function generarEliminatoriaDirecta(participaciones, datosBase, fase) {
  const participantes = ordenarParticipantes(participaciones, fase);
  const n = participantes.length;

  if (n < 2) return [];

  // Tamaño de la llave: potencia de 2 (2, 4, 8, 16, 32...)
  const powerOfTwo = Math.pow(2, Math.ceil(Math.log2(n)));

  // Rellenamos con nulls para los BYE (equipos que pasan de ronda sin jugar)
  const padded = [...participantes];
  while (padded.length < powerOfTwo) {
    padded.push(null);
  }

  const partidos = [];
  const order = ordenBracket(powerOfTwo);

  for (let i = 0; i < order.length; i += 2) {
    const localIdx = order[i];
    const visitIdx = order[i+1];

    const local = padded[localIdx];
    const visitante = padded[visitIdx];

    if (local || visitante) {
      const isBye = (local && !visitante) || (!local && visitante);

      partidos.push({
        ...datosBase,
        posicionBracket: i / 2,
        estado: isBye ? 'finalizado' : datosBase.estado,
        marcadorLocal: (local && !visitante) ? 1 : 0,
        marcadorVisitante: (!local && visitante) ? 1 : 0,
        equipoLocal: local?.participacionTemporada?.equipo?._id || local?.participacionTemporada?.equipo || null,
        equipoVisitante: visitante?.participacionTemporada?.equipo?._id || visitante?.participacionTemporada?.equipo || null,
        participacionFaseLocal: local?._id || null,
        participacionFaseVisitante: visitante?._id || null,
        etapa: determinarEtapa(powerOfTwo),
      });
    }
  }

  return partidos;
}

export function determinarEtapa(numParticipantes) {
  if (numParticipantes <= 2) return 'final';
  if (numParticipantes <= 4) return 'semifinal';
  if (numParticipantes <= 8) return 'cuartos';
  if (numParticipantes <= 16) return 'octavos';
  if (numParticipantes <= 32) return 'dieciseisavos';
  return 'treintaidosavos';
}
