// utils/repartoArbitral.js
//
// Qué equipos arbitran cada partido. Sin acceso a la base, para testearlo aislado.
import { esSoloDia } from './avisosPuros.js';
import { compartenGente, enOtraSede } from './lugarPartido.js';

/** Con menos de esto entre dos partidos, un equipo no llega a jugar uno y arbitrar el otro. */
export const MARGEN_CHOQUE = 3600000;

const dia = (fecha) => new Date(fecha).toLocaleDateString('en-CA', { timeZone: esSoloDia(fecha) ? 'UTC' : 'America/Argentina/Buenos_Aires' });
const conHora = (p) => p.fechaConfirmada !== false && !esSoloDia(p.fecha);
const conDia = (p) => p.fechaConfirmada !== false;
const equiposDe = (p) => [p.equipoLocal, p.equipoVisitante].filter(Boolean).map(String);

export const seSuperponen = (a, b, margen = MARGEN_CHOQUE) => conHora(a) && conHora(b) && Math.abs(new Date(a.fecha) - new Date(b.fecha)) < margen;

export const personasDe = (puestos) => puestos.reduce((n, p) => n + p.cantidad, 0);

/**
 * Para cada partido elige un equipo por cada lugar de `regla`. Nunca uno que juega ese partido ni que
 * tiene ocupada a esa hora a la gente de esa categoría, contando el viaje entre sedes. Entre los demás
 * prefiere a los que ya van ese día a esa cancha sin tener que viajar ni dividirse con otra categoría,
 * después a los que menos gente vienen poniendo, y desempata el sorteo.
 *
 * @param {Array} partidos a cubrir
 * @param {string[]} equipos los que pueden arbitrar
 * @param {Array<{puestos: Array<{rol: string, cantidad: number}>}>} regla un elemento por equipo designado
 * @param {Array} agenda otros partidos de esos equipos (también de otras categorías)
 * @param {Array<{equipo: string, partido: object, personas: number}>} yaDesignados
 * @param {(a: object, b: object) => number} margen milisegundos que tiene que haber entre dos partidos
 */
export function repartirEquipos({ partidos, equipos, regla, agenda = [], yaDesignados = [], margen = () => MARGEN_CHOQUE, azar = Math.random }) {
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

  /** 2 si va sólo a arbitrar; si ya va ese día, 1 por viajar de otra sede y 1 por dividirse. */
  const molestia = (e, partido) => {
    if (!conDia(partido)) return 0;
    const suyos = compromisos.get(e);
    const viaja = suyos.some((p) => conDia(p) && dia(p.fecha) === dia(partido.fecha) && compartenGente(p, partido) && enOtraSede(p, partido));
    const seDivide = suyos.some((p) => seSuperponen(p, partido, margen(p, partido)));
    return (juegaElDia.has(`${e}:${dia(partido.fecha)}`) ? 0 : 2) + (viaja ? 1 : 0) + (seDivide ? 1 : 0);
  };

  const elegidos = [];
  const sinCubrir = [];
  for (const partido of [...partidos].sort((a, b) => new Date(a.fecha) - new Date(b.fecha))) {
    const juegan = new Set(equiposDe(partido));
    const usados = new Set();
    for (const { puestos } of regla) {
      const candidatos = [...carga.keys()]
        .filter((e) => !juegan.has(e) && !usados.has(e) && !compromisos.get(e).some((p) => compartenGente(p, partido) && seSuperponen(p, partido, margen(p, partido))))
        .map((e) => ({ e, molestia: molestia(e, partido), carga: carga.get(e), suerte: azar() }))
        .sort((a, b) => a.molestia - b.molestia || a.carga - b.carga || a.suerte - b.suerte);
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
