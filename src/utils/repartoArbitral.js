// utils/repartoArbitral.js
//
// Qué equipos arbitran cada partido. Sin acceso a la base, para testearlo aislado.
import { esSoloDia } from './avisosPuros.js';

/** Con menos de esto entre dos partidos, un equipo no llega a jugar uno y arbitrar el otro. */
export const MARGEN_CHOQUE = 3600000;

const dia = (fecha) => new Date(fecha).toLocaleDateString('en-CA', { timeZone: esSoloDia(fecha) ? 'UTC' : 'America/Argentina/Buenos_Aires' });
const conHora = (p) => p.fechaConfirmada !== false && !esSoloDia(p.fecha);
const conDia = (p) => p.fechaConfirmada !== false;
const equiposDe = (p) => [p.equipoLocal, p.equipoVisitante].filter(Boolean).map(String);

export const seSuperponen = (a, b) => conHora(a) && conHora(b) && Math.abs(new Date(a.fecha) - new Date(b.fecha)) < MARGEN_CHOQUE;

export const personasDe = (puestos) => puestos.reduce((n, p) => n + p.cantidad, 0);

/**
 * Para cada partido elige un equipo por cada lugar de `regla`. Nunca uno que juega ese partido ni que
 * está ocupado a esa hora. Entre los demás prefiere a los que ya van ese día a la cancha, después a
 * los que menos gente vienen poniendo, y desempata el sorteo.
 *
 * @param {Array} partidos a cubrir
 * @param {string[]} equipos los que pueden arbitrar
 * @param {Array<{puestos: Array<{rol: string, cantidad: number}>}>} regla un elemento por equipo designado
 * @param {Array} agenda otros partidos de esos equipos (también de otras categorías)
 * @param {Array<{equipo: string, partido: object, personas: number}>} yaDesignados
 */
export function repartirEquipos({ partidos, equipos, regla, agenda = [], yaDesignados = [], azar = Math.random }) {
  const carga = new Map(equipos.map((e) => [String(e), 0]));
  const compromisos = new Map(equipos.map((e) => [String(e), []]));
  const juegaElDia = new Set();
  const vistos = new Set();
  for (const p of [...agenda, ...partidos]) {
    if (vistos.has(String(p._id))) continue;
    vistos.add(String(p._id));
    for (const e of equiposDe(p)) {
      compromisos.get(e)?.push(p);
      if (conDia(p)) juegaElDia.add(`${e}:${dia(p.fecha)}`);
    }
  }
  for (const d of yaDesignados) {
    const e = String(d.equipo);
    if (!carga.has(e)) continue;
    carga.set(e, carga.get(e) + d.personas);
    compromisos.get(e).push(d.partido);
  }

  const elegidos = [];
  const sinCubrir = [];
  for (const partido of [...partidos].sort((a, b) => new Date(a.fecha) - new Date(b.fecha))) {
    const juegan = new Set(equiposDe(partido));
    const usados = new Set();
    for (const { puestos } of regla) {
      const candidatos = [...carga.keys()]
        .filter((e) => !juegan.has(e) && !usados.has(e) && !compromisos.get(e).some((p) => seSuperponen(p, partido)))
        .map((e) => ({ e, lejos: conDia(partido) && !juegaElDia.has(`${e}:${dia(partido.fecha)}`) ? 1 : 0, carga: carga.get(e), suerte: azar() }))
        .sort((a, b) => a.lejos - b.lejos || a.carga - b.carga || a.suerte - b.suerte);
      if (!candidatos.length) {
        if (!sinCubrir.includes(partido)) sinCubrir.push(partido);
        continue;
      }
      const { e } = candidatos[0];
      usados.add(e);
      carga.set(e, carga.get(e) + personasDe(puestos));
      compromisos.get(e).push(partido);
      elegidos.push({ partido, equipo: e, puestos });
    }
  }
  return { elegidos, sinCubrir };
}
