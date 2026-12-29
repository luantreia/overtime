// utils/enlacesLlave.js
//
// Los enlaces de una llave: a qué partido va el ganador (y el perdedor) de cada uno. El avance se
// hace por el id del partido destino, no por su posición: la organización puede reordenar la
// ronda en pantalla y eso no cambia quién juega contra quién.
import mongoose from 'mongoose';

const LADOS = ['local', 'visitante'];
const CAMPOS = ['avanzaGanadorA', 'avanzaPerdedorA'];
const clave = (e) => `${e.llave}/${e.ronda}/${e.posicion}`;
const equipoDe = (p, lado) => (lado === 'local'
  ? { equipo: p.equipoLocal, pf: p.participacionFaseLocal }
  : { equipo: p.equipoVisitante, pf: p.participacionFaseVisitante });

export function ponerEquipo(p, lado, { equipo, pf }) {
  const L = lado === 'local' ? 'Local' : 'Visitante';
  p[`equipo${L}`] = equipo ?? null;
  p[`participacionFase${L}`] = pf ?? null;
}

/**
 * Da a cada partido su id, completa los enlaces con el id del destino y saca los partidos que no se
 * van a jugar: si a uno le llega un solo equipo (porque el rival quedó libre), ese equipo pasa
 * directo a la ronda siguiente.
 */
export function enlazarLlave(partidos) {
  const todos = partidos.map((p) => ({ ...p, _id: new mongoose.Types.ObjectId() }));
  const por = new Map(todos.map((p) => [clave({ ...p, posicion: p.posicionBracket }), p]));
  const destinoDe = (enlace) => (enlace ? por.get(clave(enlace)) : undefined);

  // Qué entra en cada lado: un equipo ya conocido, el resultado de otro partido, o nada.
  const entradas = new Map(todos.map((p) => [p, { local: null, visitante: null }]));
  for (const p of todos) {
    for (const lado of LADOS) if (equipoDe(p, lado).equipo) entradas.get(p)[lado] = { equipo: equipoDe(p, lado) };
  }
  for (const p of todos) {
    for (const campo of CAMPOS) {
      const destino = destinoDe(p[campo]);
      if (destino) entradas.get(destino)[p[campo].slot] = { de: p, campo };
    }
  }

  const sacados = new Set();
  for (let hubo = true; hubo;) {
    hubo = false;
    for (const p of todos) {
      // La segunda gran final no recibe a nadie por enlace: se define al terminar la primera.
      if (sacados.has(p) || p.condicional) continue;
      const suyas = LADOS.map((l) => entradas.get(p)[l]).filter(Boolean);
      if (suyas.length === 2) continue;
      const [unica = null] = suyas;
      const ganador = destinoDe(p.avanzaGanadorA);
      if (ganador) entradas.get(ganador)[p.avanzaGanadorA.slot] = unica;
      if (unica?.de) unica.de[unica.campo] = p.avanzaGanadorA;
      const perdedor = destinoDe(p.avanzaPerdedorA);
      if (perdedor) entradas.get(perdedor)[p.avanzaPerdedorA.slot] = null;
      sacados.add(p);
      hubo = true;
    }
  }

  const quedan = todos.filter((p) => !sacados.has(p));
  for (const p of quedan) {
    for (const lado of LADOS) ponerEquipo(p, lado, entradas.get(p)[lado]?.equipo ?? {});
    for (const campo of CAMPOS) {
      const destino = destinoDe(p[campo]);
      p[campo] = destino ? { ...p[campo], partido: destino._id } : null;
    }
  }
  return quedan;
}
