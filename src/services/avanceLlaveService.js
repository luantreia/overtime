// services/avanceLlaveService.js
//
// Al terminar un partido de una llave generada por el sistema, pone al ganador (y al perdedor, si
// va a algún lado) en el partido que sigue. Se puede llamar las veces que haga falta: si el equipo
// ya está, no hace nada; si se corrigió el resultado, cambia uno por el otro.
import Partido from '../models/Partido/Partido.js';
import EquipoPartido from '../models/Equipo/EquipoPartido.js';
import Convocatoria from '../models/Equipo/Convocatoria.js';
import JugadorPartido from '../models/Jugador/JugadorPartido.js';
import Fase from '../models/Competencia/Fase.js';
import { ponerEquipo } from '../utils/enlacesLlave.js';
import { coronarPorLlave } from './campeonService.js';

const AVISO_EMPATE = 'Terminó empatado: nadie pasa de ronda. Corregí el resultado para que avance el ganador.';
const AVISO_FINAL_EMPATADA = 'La final terminó empatada: falta saber quién salió campeón. Corregí el resultado.';
const AVISO_JUGADO = 'El partido que sigue ya empezó con otro equipo, así que no lo cambiamos. Revisalo a mano.';

const iguales = (a, b) => String(a ?? '') === String(b ?? '');

// De a uno por fase: dos semifinales que terminan juntas escriben en la misma final. Alcanza en
// memoria porque el backend corre en una sola instancia.
const colas = new Map();
export function enFila(clave, tarea) {
  const turno = (colas.get(clave) ?? Promise.resolve()).then(tarea);
  const cierre = turno.catch(() => {}).then(() => { if (colas.get(clave) === cierre) colas.delete(clave); });
  colas.set(clave, cierre);
  return turno;
}

/** Los EquipoPartido del partido, iguales a sus dos lados. Quien ya no juega se va con sus convocados. */
export async function sincronizarEquipos(partido) {
  const lados = [
    { equipo: partido.equipoLocal, participacionFase: partido.participacionFaseLocal, esLocal: true },
    { equipo: partido.equipoVisitante, participacionFase: partido.participacionFaseVisitante, esLocal: false },
  ].filter((l) => l.equipo);
  const ajenos = { partido: partido._id, equipo: { $nin: lados.map((l) => l.equipo) } };
  await EquipoPartido.deleteMany(ajenos);
  await JugadorPartido.deleteMany(ajenos);
  await Convocatoria.updateMany(ajenos, { $set: { estado: 'cerrada' } });
  for (const { equipo, ...datos } of lados) {
    await EquipoPartido.updateOne(
      { partido: partido._id, equipo },
      { $set: datos, $setOnInsert: { creadoPor: partido.creadoPor } },
      { upsert: true },
    );
  }
}

/**
 * @param {{ slot: 'local'|'visitante', entra: object, sale: object }[]} cambios
 *   `sale` es el otro equipo del partido que terminó: el único que se puede reemplazar. Si en el
 *   lugar hay un tercero, lo puso la organización a mano y se respeta.
 */
async function ubicar(filtro, cambios, { reactivar = false } = {}) {
  const destino = await Partido.findOne(filtro);
  if (!destino) return null;
  const actual = (slot) => (slot === 'local' ? destino.equipoLocal : destino.equipoVisitante);
  const pendientes = cambios.filter(({ slot, entra, sale }) =>
    !iguales(actual(slot), entra.equipo) && (!actual(slot) || iguales(actual(slot), sale.equipo)));
  const cancelado = reactivar && destino.estado === 'cancelado';
  if (!pendientes.length && !cancelado) return null;
  if (destino.estado !== 'programado' && !cancelado) return AVISO_JUGADO;

  // El nombre se arma solo con los dos equipos; al cambiar uno, el viejo ya no sirve.
  if (pendientes.some(({ slot }) => actual(slot)) && / vs /.test(destino.nombrePartido || '')) destino.nombrePartido = undefined;
  for (const { slot, entra } of pendientes) ponerEquipo(destino, slot, entra);
  if (cancelado) destino.estado = 'programado';
  await destino.save();
  await sincronizarEquipos(destino);
  return null;
}

/** La segunda gran final se juega sólo si gana quien venía de perdedores. */
async function resolverDesempate(partido, ganaLocal, local, visitante) {
  const filtro = { fase: partido.fase, llave: 'gran_final', ronda: 2 };
  if (!ganaLocal) {
    return ubicar(filtro, [
      { slot: 'local', entra: local, sale: visitante },
      { slot: 'visitante', entra: visitante, sale: local },
    ], { reactivar: true });
  }
  const desempate = await Partido.findOne(filtro);
  if (!desempate || desempate.estado === 'cancelado') return null;
  if (desempate.estado !== 'programado') return AVISO_JUGADO;
  desempate.estado = 'cancelado';
  await desempate.save();
  return null;
}

async function avanzar(partidoId) {
  // Se relee adentro de la fila: pudo corregirse mientras esperaba.
  const p = await Partido.findById(partidoId).lean();
  if (!p?.llave || !p.fase || p.estado !== 'finalizado' || !p.equipoLocal || !p.equipoVisitante) return null;
  const desempata = p.llave === 'gran_final' && p.ronda === 1;
  const final = !p.avanzaGanadorA && (p.llave === 'gran_final' || (p.llave === 'ganadores' && p.etapa === 'final'));
  if (!p.avanzaGanadorA && !p.avanzaPerdedorA && !final) return null;

  // A ida y vuelta el que pasa sale de los dos partidos: no se decide con uno.
  const fase = await Fase.findById(p.fase).select('temporada tipo configuracion.playoff configuracion.progresion').lean();
  if (fase?.configuracion?.playoff?.idaYVuelta) return null;
  if (p.marcadorLocal === p.marcadorVisitante) return final ? AVISO_FINAL_EMPATADA : AVISO_EMPATE;

  const ganaLocal = p.marcadorLocal > p.marcadorVisitante;
  const local = { equipo: p.equipoLocal, pf: p.participacionFaseLocal };
  const visitante = { equipo: p.equipoVisitante, pf: p.participacionFaseVisitante };
  const [ganador, perdedor] = ganaLocal ? [local, visitante] : [visitante, local];
  // En la primera gran final, si gana quien venía de perdedores todavía no hay campeón.
  if (final) await coronarPorLlave(fase, desempata && !ganaLocal ? null : ganador.equipo, perdedor.equipo);
  if (desempata) return resolverDesempate(p, ganaLocal, local, visitante);
  // Con dos equipos en doble eliminación, los dos van al mismo partido: se cambian juntos.
  const destinos = new Map();
  for (const [enlace, entra, sale] of [[p.avanzaGanadorA, ganador, perdedor], [p.avanzaPerdedorA, perdedor, ganador]]) {
    if (!enlace?.partido) continue;
    const clave = String(enlace.partido);
    destinos.set(clave, [...(destinos.get(clave) ?? []), { slot: enlace.slot, entra, sale }]);
  }
  let aviso = null;
  for (const [destino, cambios] of destinos) {
    aviso = (await ubicar({ _id: destino, fase: p.fase }, cambios)) ?? aviso;
  }
  return aviso;
}

/** @returns {Promise<string|null>} un aviso para mostrar a quien cargó el resultado, o null */
export async function avanzarLlave(partidoId) {
  const p = await Partido.findById(partidoId).select('fase').lean();
  return p?.fase ? enFila(String(p.fase), () => avanzar(partidoId)) : null;
}
