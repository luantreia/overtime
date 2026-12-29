import Partido from '../models/Partido/Partido.js';
import SetPartido from '../models/Partido/SetPartido.js';
import JugadorPartido from '../models/Jugador/JugadorPartido.js';
import EstadisticasJugadorSet from '../models/Jugador/EstadisticasJugadorSet.js';
import EstadisticasJugadorPartidoManual from '../models/Jugador/EstadisticasJugadorPartidoManual.js';
import PlanillaEquipo from '../models/Equipo/PlanillaEquipo.js';
import PlanillaPresente from '../models/Equipo/PlanillaPresente.js';
import PlanillaEstadistica from '../models/Equipo/PlanillaEstadistica.js';
import Jugador from '../models/Jugador/Jugador.js';

const PARTIDOS_MIRADOS = 20;
/** Con menos tiros que esto, un porcentaje no dice nada (1 de 1 sería el mejor tirador). */
const TIROS_MINIMOS = 10;

const nombreDe = (j) => j?.alias || [j?.nombre, j?.apellido].filter(Boolean).join(' ').trim() || 'Jugador';

/**
 * Cómo viene el rival en la modalidad y categoría del partido: forma, historial y tiradores.
 *
 * Usa SÓLO estadísticas públicas y las planillas del propio equipo. Las planillas del rival y lo
 * que la organización no publicó no se tocan ni se insinúan. Cada partido aporta una sola fuente.
 */
export async function resumenRival(equipoId, partido) {
  const [local, visitante] = [partido.equipoLocal, partido.equipoVisitante].map((e) => (e ? String(e._id ?? e) : null));
  const rival = local === String(equipoId) ? visitante : local;
  if (!rival) return null;

  const partidos = await Partido.find({
    _id: { $ne: partido._id },
    $or: [{ equipoLocal: rival }, { equipoVisitante: rival }],
    estado: 'finalizado',
    modalidad: partido.modalidad,
    categoria: partido.categoria,
    fecha: { $lt: partido.fecha },
  })
    .select('fecha equipoLocal equipoVisitante marcadorLocal marcadorVisitante')
    .populate('equipoLocal equipoVisitante', 'nombre')
    .sort({ fecha: -1 })
    .lean();

  const vistaDe = (equipo) => (p) => {
    const esLocal = String(p.equipoLocal?._id) === equipo;
    const aFavor = (esLocal ? p.marcadorLocal : p.marcadorVisitante) ?? 0;
    const enContra = (esLocal ? p.marcadorVisitante : p.marcadorLocal) ?? 0;
    return {
      partidoId: String(p._id),
      fecha: p.fecha,
      contra: (esLocal ? p.equipoVisitante : p.equipoLocal)?.nombre ?? 'Rival',
      aFavor,
      enContra,
      resultado: aFavor > enContra ? 'ganado' : aFavor < enContra ? 'perdido' : 'empate',
    };
  };
  const contraNosotros = partidos.filter((p) =>
    [p.equipoLocal?._id, p.equipoVisitante?._id].some((id) => String(id) === String(equipoId)));

  return {
    rivalId: rival,
    /** Desde el lado del rival. */
    forma: partidos.slice(0, 5).map(vistaDe(rival)),
    /** Desde nuestro lado. */
    historial: contraNosotros.slice(0, 10).map(vistaDe(String(equipoId))),
    destacados: await tiradores(equipoId, rival, partidos.slice(0, PARTIDOS_MIRADOS).map((p) => p._id)),
  };
}

async function tiradores(equipoId, rival, partidoIds) {
  if (!partidoIds.length) return [];
  const [sets, jps, planillas] = await Promise.all([
    SetPartido.find({ partido: { $in: partidoIds } }).select('partido').lean(),
    JugadorPartido.find({ partido: { $in: partidoIds }, equipo: rival }).select('partido jugador').lean(),
    PlanillaEquipo.find({ partido: { $in: partidoIds }, equipo: equipoId, tipoDuenio: 'equipo' }).select('partido fuentePreferida').lean(),
  ]);
  const [porSet, directas, presentes] = await Promise.all([
    EstadisticasJugadorSet.find({ set: { $in: sets.map((s) => s._id) }, equipo: rival, estadoPublicacion: 'publica' })
      .select('set jugador throws hits').lean(),
    EstadisticasJugadorPartidoManual.find({ jugadorPartido: { $in: jps.map((j) => j._id) }, estadoPublicacion: 'publica' })
      .select('jugadorPartido throws hits').lean(),
    PlanillaPresente.find({ planilla: { $in: planillas.map((p) => p._id) }, equipo: rival }).select('planilla jugador').lean(),
  ]);
  const propias = await PlanillaEstadistica.find({ planillaPresente: { $in: presentes.map((p) => p._id) } })
    .select('planilla planillaPresente throws hits').lean();

  const mapa = (docs, valor) => new Map(docs.map((d) => [String(d._id), valor(d)]));
  const partidoDeSet = mapa(sets, (s) => String(s.partido));
  const jpPorId = mapa(jps, (j) => j);
  const planillaPorId = mapa(planillas, (p) => p);
  const jugadorDePresente = mapa(presentes, (p) => String(p.jugador));

  const fuentes = { sets: new Map(), directa: new Map(), planilla: new Map() };
  const anotar = (fuente, partido, jugador, fila) => {
    if (!partido || !jugador) return;
    const filas = fuentes[fuente].get(partido) ?? [];
    filas.push({ jugador, throws: fila.throws || 0, hits: fila.hits || 0 });
    fuentes[fuente].set(partido, filas);
  };
  for (const s of porSet) anotar('sets', partidoDeSet.get(String(s.set)), String(s.jugador), s);
  for (const d of directas) {
    const jp = jpPorId.get(String(d.jugadorPartido));
    anotar('directa', jp && String(jp.partido), jp && String(jp.jugador), d);
  }
  for (const p of propias) {
    anotar('planilla', String(planillaPorId.get(String(p.planilla))?.partido ?? ''), jugadorDePresente.get(String(p.planillaPresente)), p);
  }

  const preferida = new Map(planillas.map((p) => [String(p.partido), p.fuentePreferida]));
  const total = new Map();
  for (const id of partidoIds.map(String)) {
    const orden = preferida.get(id) === 'planilla' ? ['planilla', 'sets', 'directa'] : ['sets', 'directa', 'planilla'];
    const filas = orden.map((f) => fuentes[f].get(id)).find(Boolean) ?? [];
    for (const f of filas) {
      const acc = total.get(f.jugador) ?? { throws: 0, hits: 0, partidos: new Set() };
      acc.throws += f.throws;
      acc.hits += f.hits;
      acc.partidos.add(id);
      total.set(f.jugador, acc);
    }
  }

  const mejores = [...total.entries()]
    .filter(([, t]) => t.throws >= TIROS_MINIMOS)
    .map(([jugadorId, t]) => ({ jugadorId, throws: t.throws, hits: t.hits, efectividad: t.hits / t.throws, partidos: t.partidos.size }))
    .sort((a, b) => b.efectividad - a.efectividad || b.throws - a.throws)
    .slice(0, 3);
  const fichas = await Jugador.find({ _id: { $in: mejores.map((m) => m.jugadorId) } }).select('nombre apellido alias').lean();
  const nombres = mapa(fichas, nombreDe);
  return mejores.map((m) => ({ ...m, jugador: nombres.get(m.jugadorId) ?? 'Jugador' }));
}
