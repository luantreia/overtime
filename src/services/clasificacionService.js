// services/clasificacionService.js
//
// Al cerrar una fase, sus clasificados pasan a la que sigue y, si es un playoff, los cruces se arman
// solos. Si se reabrió y al cerrarla de nuevo cambió quién pasa, se cambian esos equipos en los
// partidos que ya estaban (con su fecha, sede y árbitros), siempre que no se haya jugado ninguno.
import Fase from '../models/Competencia/Fase.js';
import Temporada from '../models/Competencia/Temporada.js';
import '../models/Competencia/Competencia.js';
import ParticipacionFase from '../models/Equipo/ParticipacionFase.js';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import Partido from '../models/Partido/Partido.js';
import { shuffleArray } from '../utils/helpers.js';
import { ponerEquipo } from '../utils/enlacesLlave.js';
import { enFila, sincronizarEquipos } from './avanceLlaveService.js';
import { crearFixtureUnaVez } from './fixtureService.js';

const SALIDAS = [['ganadores', 'destinoGanadores'], ['perdedores', 'destinoPerdedores']];
const ptDe = (fila) => String(fila.participacionTemporada?._id ?? fila.participacionTemporada ?? '');
const grupoDe = (fase, fila) => (fase.tipo === 'grupo' ? fila.grupo : fila.division) || 'General';

/** Primero todos los primeros, después todos los segundos…: así los cruces mezclan los grupos. */
const porMerito = (fase, filas) => [...filas].sort((a, b) =>
  (a.posicion - b.posicion) || grupoDe(fase, a).localeCompare(grupoDe(fase, b)));

/** ¿Quedó empatado en todo el último que pasa con el primero que no? Devuelve su puesto, o null. */
function empateEnElCorte(fase, tabla, clasifican, sigueEmpatado) {
  for (const ultimo of tabla.filter((f) => f.posicion === clasifican)) {
    const siguiente = tabla.find((f) => f.posicion === clasifican + 1 && grupoDe(fase, f) === grupoDe(fase, ultimo));
    if (siguiente && sigueEmpatado(ultimo, siguiente)) return clasifican;
  }
  return null;
}

/** Los suma a la fase que sigue, en ese orden. Los lugares que ya ocupa un invitado se respetan. */
async function sumar({ destino, orden, estrategia }) {
  const estan = await ParticipacionFase.find({ fase: destino._id }).select('participacionTemporada seed').lean();
  const yaEstan = new Set(estan.map(ptDe));
  const ocupados = new Set(estan.map((p) => p.seed).filter((s) => s !== null && s !== undefined));
  const puestos = orden.map((_, i) => i + 1);
  if (estrategia === 'aleatorio') shuffleArray(puestos);
  let nuevos = 0;
  for (const [i, participacionTemporada] of orden.entries()) {
    if (yaEstan.has(participacionTemporada)) continue;
    let seed = null;
    if (estrategia !== 'manual') {
      seed = puestos[i];
      while (ocupados.has(seed)) seed += 1;
      ocupados.add(seed);
    }
    await ParticipacionFase.create({ participacionTemporada, fase: destino._id, seed });
    nuevos += 1;
  }
  return nuevos;
}

/** Cambia a los clasificados de antes por los de ahora, puesto por puesto. */
async function reemplazar({ destino, antes, ahora }) {
  const previas = await ParticipacionFase.find({ fase: destino._id, participacionTemporada: { $in: antes } }).lean();
  const filaDe = new Map(previas.map((p) => [ptDe(p), p]));
  const cambios = antes.map((sale, i) => ({ sale, entra: ahora[i], seed: filaDe.get(sale)?.seed ?? null }))
    .filter(({ sale, entra }) => sale !== entra && filaDe.has(sale));

  const pf = new Map();
  for (const { entra, seed } of cambios) {
    pf.set(entra, await ParticipacionFase.findOneAndUpdate(
      { fase: destino._id, participacionTemporada: entra }, { $set: { seed } }, { upsert: true, new: true }).lean());
  }
  const equipos = new Map((await ParticipacionTemporada.find({ _id: { $in: [...antes, ...ahora] } }).select('equipo').lean())
    .map((p) => [String(p._id), p.equipo]));
  const porEquipo = new Map(cambios.map(({ sale, entra }) =>
    [String(equipos.get(sale)), { equipo: equipos.get(entra), pf: pf.get(entra)._id }]));

  for (const partido of await Partido.find({ fase: destino._id })) {
    const lados = [['local', partido.equipoLocal], ['visitante', partido.equipoVisitante]]
      .map(([lado, equipo]) => [lado, porEquipo.get(String(equipo ?? ''))]).filter(([, nuevo]) => nuevo);
    if (!lados.length) continue;
    // El nombre se arma solo con los dos equipos; el viejo ya no sirve.
    if (/ vs /.test(partido.nombrePartido || '')) partido.nombrePartido = undefined;
    for (const [lado, nuevo] of lados) ponerEquipo(partido, lado, nuevo);
    await partido.save();
    await sincronizarEquipos(partido);
  }
  const quedan = new Set(ahora);
  await ParticipacionFase.deleteMany({ fase: destino._id, participacionTemporada: { $in: antes.filter((id) => !quedan.has(id)) } });
}

/** Por qué todavía no se pueden armar los cruces, o null. */
async function faltaAlgo({ destino, fase, corte, jugada }) {
  if (!jugada) return 'No hay partidos jugados, así que no hay orden para armar los cruces.';
  if (corte) return `El ${corte}.º y el ${corte + 1}.º terminaron empatados en todo. Revisá quién pasa y después generá los cruces.`;
  const { estrategiaSembrado, mejoresAdicionales } = fase.configuracion.progresion;
  if (estrategiaSembrado === 'manual') return 'Elegiste ordenar los cruces a mano: acomodá a los equipos y después generalos.';
  if (mejoresAdicionales?.cantidad > 0) return 'Falta sumar a los mejores de los que no pasaron directo. Agregalos y después generá los cruces.';
  const abiertas = await Fase.find({
    _id: { $ne: fase._id }, temporada: destino.temporada, estado: { $ne: 'finalizada' },
    $or: [{ 'configuracion.progresion.destinoGanadores': destino._id }, { 'configuracion.progresion.destinoPerdedores': destino._id }],
  }).select('nombre').lean();
  if (abiertas.length) return `Los cruces se arman cuando también cierres ${abiertas.map((f) => f.nombre).join(' y ')}.`;
  return null;
}

async function pasarA({ destino, fase, antes, ahora, corte, jugada, uid }) {
  const base = { fase: String(destino._id), nombre: destino.nombre, nuevos: 0, partidos: 0, estado: 'pendiente', aviso: null };
  const esLlave = destino.tipo === 'playoff';
  const partidos = await Partido.find({ fase: destino._id }).select('estado').lean();
  const cambio = antes.length > 0 && antes.join() !== ahora.join();

  if (cambio && partidos.some((p) => ['en_juego', 'finalizado'].includes(p.estado))) {
    return { ...base, conserva: antes, aviso: `${destino.nombre} ya empezó, así que no cambiamos los equipos aunque la tabla sea otra. Revisalo a mano.` };
  }
  if (cambio && partidos.length && antes.length !== ahora.length) {
    return { ...base, conserva: antes, aviso: `Ahora clasifica otra cantidad de equipos y ${destino.nombre} ya tenía partidos. Limpiá esa fase y volvé a cerrar esta.` };
  }
  if (cambio && partidos.length) {
    await reemplazar({ destino, antes, ahora });
    return { ...base, estado: 'actualizados', aviso: corte ? `El ${corte}.º y el ${corte + 1}.º terminaron empatados en todo. Revisá quién pasa.` : null };
  }
  if (cambio) await ParticipacionFase.deleteMany({ fase: destino._id, participacionTemporada: { $in: antes } });

  const nuevos = await sumar({ destino, orden: ahora, estrategia: fase.configuracion.progresion.estrategiaSembrado });
  if (!esLlave) return { ...base, nuevos };
  if (partidos.length) {
    return { ...base, nuevos, estado: 'estaban', aviso: nuevos ? `${destino.nombre} ya tenía partidos: los equipos que se sumaron no están en los cruces.` : null };
  }
  const aviso = await faltaAlgo({ destino, fase, corte, jugada });
  if (aviso) return { ...base, nuevos, aviso };
  if (await ParticipacionFase.countDocuments({ fase: destino._id }) < 2) return { ...base, nuevos, aviso: 'Hacen falta al menos 2 equipos para armar los cruces.' };

  const temporada = await Temporada.findById(destino.temporada).populate('competencia').lean();
  try {
    const cantidad = await crearFixtureUnaVez({
      fase: destino, competencia: temporada.competencia, temporadaId: temporada._id, uid, fecha: destino.fechaInicio || undefined,
    });
    return { ...base, nuevos, partidos: cantidad, estado: 'armados' };
  } catch (error) {
    // La fase ya quedó bien cerrada: un problema con los cruces no puede hacerlo fallar.
    console.error('[cruces] no se pudieron armar', String(destino._id), error.message);
    return { ...base, nuevos, aviso: 'No pudimos armar los cruces. Generalos desde esa fase.' };
  }
}

/**
 * @param {object} fase documento de la fase que se cierra; le anota quiénes pasaron
 * @param {object[]} tabla ya ordenada, con `posicion`
 * @returns {Promise<{ fase, nombre, nuevos, partidos, estado: 'armados'|'actualizados'|'estaban'|'pendiente', aviso }[]>}
 */
export async function pasarClasificados({ fase, tabla, sigueEmpatado, uid }) {
  const { progresion } = fase.configuracion;
  const clasifican = progresion.clasificanDirecto;
  if (!(clasifican > 0)) return [];
  const orden = porMerito(fase, tabla).filter(ptDe);
  const grupos = {
    ganadores: orden.filter((f) => f.posicion <= clasifican).map(ptDe),
    perdedores: orden.filter((f) => f.posicion > clasifican).map(ptDe),
  };
  const corte = empateEnElCorte(fase, tabla, clasifican, sigueEmpatado);
  const jugada = tabla.some((f) => f.partidosJugados > 0);

  const salida = [];
  for (const [cuales, campo] of SALIDAS) {
    if (!progresion[campo]) continue;
    // De otra temporada no: sería escribir en la competencia de otro.
    const destino = await Fase.findOne({ _id: progresion[campo], temporada: fase.temporada });
    if (!destino) continue;
    const antes = (fase.pasaron?.[cuales] ?? []).map(String);
    const { conserva, ...resultado } = await enFila(String(destino._id), () =>
      pasarA({ destino, fase, antes, ahora: grupos[cuales], corte, jugada, uid: uid ?? fase.creadoPor }));
    fase.set(`pasaron.${cuales}`, conserva ?? grupos[cuales]);
    salida.push({ ...resultado, cuales });
  }
  return salida;
}

/** Al reabrir una fase cerrada antes de que se anotara quién pasó, se deduce de la que sigue. */
export async function recordarClasificados(faseId) {
  const fase = await Fase.findById(faseId);
  const progresion = fase?.configuracion?.progresion;
  const clasifican = progresion?.clasificanDirecto;
  if (!(clasifican > 0) || fase.pasaron?.ganadores?.length || fase.pasaron?.perdedores?.length) return;
  const orden = porMerito(fase, await ParticipacionFase.find({ fase: faseId, posicion: { $ne: null } }).lean());
  for (const [cuales, campo] of SALIDAS) {
    if (!progresion[campo]) continue;
    const alla = new Set((await ParticipacionFase.find({ fase: progresion[campo] }).select('participacionTemporada').lean()).map(ptDe));
    fase.set(`pasaron.${cuales}`, orden.filter((f) => (cuales === 'ganadores') === (f.posicion <= clasifican)).map(ptDe).filter((id) => alla.has(id)));
  }
  await fase.save();
}
