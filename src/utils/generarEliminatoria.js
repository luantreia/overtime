// utils/generarEliminatoria.js
import { shuffleArray } from './helpers.js';
import { enlazarLlave } from './enlacesLlave.js';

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

/**
 * La llave entera, de la primera ronda a la final (y el tercer puesto si la fase lo pide). Las
 * rondas siguientes salen sin equipos: los pone services/avanceLlaveService.js cuando termina cada
 * partido. Con una cantidad que no es potencia de 2, los mejores entran directo en la segunda ronda.
 */
export function generarEliminatoriaDirecta(participaciones, datosBase, fase) {
  const participantes = ordenarParticipantes(participaciones, fase);
  if (participantes.length < 2) return [];

  // Tamaño de la llave: potencia de 2 (2, 4, 8, 16, 32...)
  const rondas = Math.ceil(Math.log2(participantes.length));
  const tamanio = 2 ** rondas;
  const orden = ordenBracket(tamanio);
  const conTercero = Boolean(fase.configuracion?.playoff?.tercerPuesto) && rondas > 1;
  const equipoDe = (pf) => pf?.participacionTemporada?.equipo?._id || pf?.participacionTemporada?.equipo || null;
  const lado = (i) => (i % 2 === 0 ? 'local' : 'visitante');

  const partidos = [];
  for (let ronda = 1; ronda <= rondas; ronda++) {
    for (let pos = 0; pos < tamanio / 2 ** ronda; pos++) {
      const [local, visitante] = ronda === 1 ? [participantes[orden[2 * pos]], participantes[orden[2 * pos + 1]]] : [];
      partidos.push({
        ...datosBase,
        llave: 'ganadores',
        ronda,
        posicionBracket: pos,
        etapa: determinarEtapa(tamanio / 2 ** (ronda - 1)),
        marcadorLocal: 0,
        marcadorVisitante: 0,
        equipoLocal: equipoDe(local),
        equipoVisitante: equipoDe(visitante),
        participacionFaseLocal: local?._id || null,
        participacionFaseVisitante: visitante?._id || null,
        avanzaGanadorA: ronda < rondas ? { llave: 'ganadores', ronda: ronda + 1, posicion: Math.floor(pos / 2), slot: lado(pos) } : null,
        avanzaPerdedorA: conTercero && ronda === rondas - 1 ? { llave: 'perdedores', ronda: 1, posicion: 0, slot: lado(pos) } : null,
      });
    }
  }
  if (conTercero) {
    partidos.push({
      ...datosBase,
      llave: 'perdedores',
      ronda: 1,
      posicionBracket: 0,
      etapa: 'tercer_puesto',
      marcadorLocal: 0,
      marcadorVisitante: 0,
      equipoLocal: null,
      equipoVisitante: null,
      participacionFaseLocal: null,
      participacionFaseVisitante: null,
      avanzaGanadorA: null,
      avanzaPerdedorA: null,
    });
  }
  return enlazarLlave(partidos);
}

export function determinarEtapa(numParticipantes) {
  if (numParticipantes <= 2) return 'final';
  if (numParticipantes <= 4) return 'semifinal';
  if (numParticipantes <= 8) return 'cuartos';
  if (numParticipantes <= 16) return 'octavos';
  if (numParticipantes <= 32) return 'dieciseisavos';
  return 'treintaidosavos';
}
