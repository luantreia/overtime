// services/designacionArbitralService.js
//
// Equipos designados para arbitrar un partido que no juegan. La organización dice cuánta gente pone
// cada equipo y en qué puesto (a mano o por sorteo); quién va lo elige el equipo, o se anota cada uno.
import mongoose from 'mongoose';
import DesignacionArbitral from '../models/Partido/DesignacionArbitral.js';
import AsignacionPartido from '../models/Partido/AsignacionPartido.js';
import Partido from '../models/Partido/Partido.js';
import Fase from '../models/Competencia/Fase.js';
import ParticipacionFase from '../models/Equipo/ParticipacionFase.js';
import '../models/Equipo/ParticipacionTemporada.js';
import Equipo from '../models/Equipo/Equipo.js';
import MiembroEquipo from '../models/Equipo/MiembroEquipo.js';
import Jugador from '../models/Jugador/Jugador.js';
import JugadorEquipo from '../models/Jugador/JugadorEquipo.js';
import '../models/Competencia/Competencia.js';
import '../models/Sede/Sede.js';
import Usuario from '../models/Usuario.js';
import { CUERPO_ARBITRAL, NOMBRE_ROL_PARTIDO, ROLES_ARBITRO } from '../constants/matchPermissions.js';
import { personasDe, repartirEquipos, seSuperponen } from '../utils/repartoArbitral.js';
import { compartenGente, enOtraSede, mismaJornada } from '../utils/lugarPartido.js';
import { textoDesignado, textoYaNoDesignado } from '../utils/avisosPuros.js';
import { hasTeamPermission } from './teamPermissionService.js';
import { plantelVigenteEn } from './plantelService.js';
import { adminsDelEquipo, avisarSinBloquear, crear } from './notificacionService.js';
import { impedimentoDeJornada } from './impedimentosJornadaService.js';
import { margenEntrePartidos } from './margenJornadaService.js';
import { avisarAsignados, ventanaDeAcceso } from './cuerpoArbitralService.js';

// Hasta dónde se buscan otros partidos al mirar choques: cubre la jornada con los partidos más largos.
const VENTANA = 4 * 3600000;
const PERMISO_EQUIPO = 'lineup.manage';
const ROLES = Object.keys(CUERPO_ARBITRAL);
const POR_JUGAR = ['programado', 'en_juego'];
const CAMPOS_AGENDA = 'categoria fecha fechaConfirmada estado equipoLocal equipoVisitante nombrePartido actividad sede ubicacion';

export class DesignacionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const juegan = (p) => [p.equipoLocal, p.equipoVisitante].filter(Boolean).map((e) => String(e._id ?? e));
const mismosPuestos = (a, b) => ROLES.every((rol) => (a.find((p) => p.rol === rol)?.cantidad ?? 0) === (b.find((p) => p.rol === rol)?.cantidad ?? 0));
/** «Juez de línea x2, Cronometrista». */
export const resumenPuestos = (puestos) => puestos.map((p) => `${NOMBRE_ROL_PARTIDO[p.rol]}${p.cantidad > 1 ? ` x${p.cantidad}` : ''}`).join(', ');

// --- Lo que decide la organización ---

/**
 * Error legible, o null. Mira juntos los puestos que cubre la organización y los de los equipos.
 * `equipos` undefined: quedan los que ya estaban.
 */
export async function errorDeDesignaciones({ partido, puestos, equipos }) {
  if (equipos !== undefined) {
    if (!Array.isArray(equipos) || equipos.length > 4) return 'Los equipos designados no son válidos';
    const vistos = new Set();
    for (const d of equipos) {
      if (!d || !mongoose.isValidObjectId(d.equipo) || !Array.isArray(d.puestos) || !d.puestos.length) return 'Elegí el equipo y qué puestos cubre';
      const id = String(d.equipo);
      if (vistos.has(id)) return 'Un equipo está designado dos veces en el mismo partido';
      vistos.add(id);
      if (juegan(partido).includes(id)) return 'Un equipo no puede arbitrar el partido que juega';
      const roles = d.puestos.map((p) => p?.rol);
      if (new Set(roles).size !== roles.length) return 'Hay un puesto repetido en el mismo equipo';
      if (d.puestos.some((p) => !CUERPO_ARBITRAL[p?.rol] || !Number.isInteger(p.cantidad) || p.cantidad < 1)) return 'Hay un puesto que no existe o sin cantidad';
    }
    if (await Equipo.countDocuments({ _id: { $in: [...vistos] } }) !== vistos.size) return 'Alguno de los equipos ya no existe';
  }

  const quedan = equipos ?? await DesignacionArbitral.find({ partido: partido._id }).lean();
  for (const rol of ROLES) {
    const total = puestos.filter((p) => p.rol === rol).length
      + quedan.flatMap((d) => d.puestos).filter((p) => p.rol === rol).reduce((n, p) => n + p.cantidad, 0);
    if (total > CUERPO_ARBITRAL[rol]) return `Sólo puede haber ${CUERPO_ARBITRAL[rol]} en el puesto ${NOMBRE_ROL_PARTIDO[rol]}, contando a los equipos`;
  }

  // Alguien que ya puso un equipo no puede ocupar además otro lugar.
  const deEquipos = await AsignacionPartido.find({ partido: partido._id, estado: 'activa', equipo: { $in: quedan.map((d) => d.equipo) } }).lean();
  const repetida = puestos.some((p) => deEquipos.some((a) => a.usuarioId === String(p.usuarioId)
    && (a.rol === p.rol || (ROLES_ARBITRO.includes(a.rol) && ROLES_ARBITRO.includes(p.rol)))));
  return repetida ? 'Una de las personas ya va por el equipo designado' : null;
}

function avisarEquipo(equipoId, texto, { uid, entidadId }) {
  avisarSinBloquear(async () => crear(await adminsDelEquipo(equipoId, PERMISO_EQUIPO), {
    tipo: 'arbitraje-equipo', ...texto, link: '/competencias?ver=arbitraje', app: 'dt', entidad: 'partido', entidadId, excluir: [uid],
  }));
}

/** Deja a estos equipos, y sólo a estos, designados en el partido. Ya tiene que estar validado. */
export async function guardarDesignaciones({ partido, equipos, uid }) {
  const actuales = await DesignacionArbitral.find({ partido: partido._id });
  const pedidos = new Set(equipos.map((d) => String(d.equipo)));
  const avisar = (equipo, texto) => {
    if (partido.estado === 'programado') avisarEquipo(equipo, texto, { uid, entidadId: partido._id });
  };

  for (const d of actuales.filter((x) => !pedidos.has(String(x.equipo)))) {
    await AsignacionPartido.deleteMany({ partido: partido._id, equipo: d.equipo });
    await d.deleteOne();
    avisar(d.equipo, textoYaNoDesignado(partido.nombrePartido));
  }
  for (const { equipo, puestos: crudos } of equipos) {
    const puestos = crudos.map(({ rol, cantidad }) => ({ rol, cantidad }));
    const previa = actuales.find((d) => String(d.equipo) === String(equipo));
    if (previa && mismosPuestos(previa.puestos, puestos)) continue;
    await DesignacionArbitral.findOneAndUpdate(
      { partido: partido._id, equipo },
      { $set: { puestos, origen: 'manual' }, $setOnInsert: { creadoPor: uid } },
      { upsert: true, runValidators: true },
    );
    if (previa) await sacarSobrantes({ partido: partido._id, equipo, puestos });
    avisar(equipo, textoDesignado(resumenPuestos(puestos), partido.nombrePartido, partido.fechaConfirmada === false ? null : partido.fecha));
  }
}

/** Si ahora se piden menos, quedan los que se anotaron primero. */
async function sacarSobrantes({ partido, equipo, puestos }) {
  const suyas = await AsignacionPartido.find({ partido, equipo, estado: 'activa' }).sort({ createdAt: 1, _id: 1 }).select('rol').lean();
  const sobran = suyas.filter((a) => suyas.filter((b) => b.rol === a.rol).indexOf(a) >= (puestos.find((p) => p.rol === a.rol)?.cantidad ?? 0));
  if (sobran.length) await AsignacionPartido.deleteMany({ _id: { $in: sobran.map((a) => a._id) } });
}

export const designacionesDePartidos = (partidos) => DesignacionArbitral.find({ partido: { $in: partidos } }).populate('equipo', 'nombre escudo').lean();

/** Equipos designados que juegan ese partido, otro a la misma hora o en otra sede. Informa, no impide: pueden mandar a otra gente. */
export async function choquesDeEquipos(partidos) {
  const designaciones = await designacionesDePartidos(partidos.map((p) => p._id));
  if (!designaciones.length) return [];
  const equipos = designaciones.map((d) => d.equipo?._id).filter(Boolean);
  const tiempos = partidos.map((p) => +new Date(p.fecha));
  const agenda = await Partido.find({
    $and: [
      { $or: [{ equipoLocal: { $in: equipos } }, { equipoVisitante: { $in: equipos } }] },
      { $or: [
        { fecha: { $gt: new Date(Math.min(...tiempos) - VENTANA), $lt: new Date(Math.max(...tiempos) + VENTANA) } },
        { actividad: { $in: partidos.map((p) => p.actividad).filter(Boolean) } },
      ] },
    ],
    estado: { $in: POR_JUGAR },
  }).select(CAMPOS_AGENDA).lean();
  const [alcanza, sePisan] = await Promise.all([margenEntrePartidos(partidos), margenEntrePartidos(partidos, { viaje: false })]);
  const avisos = [];
  for (const d of designaciones) {
    if (!d.equipo) continue;
    const id = String(d.equipo._id);
    const partido = partidos.find((p) => String(p._id) === String(d.partido));
    const suyos = agenda.filter((p) => String(p._id) !== String(partido._id) && juegan(p).includes(id));
    const mismaGente = suyos.filter((p) => compartenGente(p, partido));
    const avisar = (texto) => avisos.push({ partido: String(d.partido), texto: `${d.equipo.nombre} ${texto}` });
    if (juegan(partido).includes(id)) avisar('juega el partido que tiene que arbitrar.');
    else if (mismaGente.some((p) => seSuperponen(p, partido, sePisan(p, partido)))) avisar('juega a la misma hora que tiene que arbitrar: va a necesitar otra gente.');
    else if (suyos.some((p) => seSuperponen(p, partido, sePisan(p, partido)))) avisar('juega con otra categoría a la misma hora que tiene que arbitrar.');
    else if (mismaGente.some((p) => seSuperponen(p, partido, alcanza(p, partido)))) avisar('tiene menos de una hora para llegar de la sede donde juega a la que arbitra.');
    else if (mismaGente.some((p) => mismaJornada(p, partido) && enOtraSede(p, partido))) avisar('juega en una sede y arbitra en la otra.');
  }
  return avisos;
}

/**
 * Sortea qué equipos arbitran los partidos que faltan jugar de una fase, según su reglamento.
 * No toca lo designado a mano ni los partidos donde un equipo ya puso gente. Sin `rehacer`, tampoco
 * lo que salió de un sorteo anterior. Con `partidos`, sólo mira ésos (los de una jornada).
 */
export async function sortearFase({ faseId, uid, rehacer = false, partidos = null }) {
  const fase = await Fase.findById(faseId).select('nombre configuracion.arbitraje').lean();
  if (!fase) throw new DesignacionError(404, 'Fase no encontrada');
  const regla = fase.configuracion?.arbitraje?.equipos ?? [];
  if (!regla.length) throw new DesignacionError(400, 'Primero definí en el reglamento de la fase qué puestos pone cada equipo.');

  const participaciones = await ParticipacionFase.find({ fase: faseId }).populate('participacionTemporada', 'equipo').lean();
  const equipos = [...new Set(participaciones.map((p) => p.participacionTemporada?.equipo).filter(Boolean).map(String))];
  const todos = await Partido.find({ fase: faseId, estado: 'programado', ...(partidos ? { _id: { $in: partidos } } : {}) }).select(CAMPOS_AGENDA).lean();
  const ids = todos.map((p) => p._id);
  const [previas, asignadas] = await Promise.all([
    DesignacionArbitral.find({ partido: { $in: ids } }).lean(),
    AsignacionPartido.find({ partido: { $in: ids }, estado: 'activa', rol: { $in: ROLES } }).select('partido rol equipo').lean(),
  ]);
  const de = (lista, p) => lista.filter((x) => String(x.partido) === String(p._id));
  const intocable = (p) => de(previas, p).some((d) => !rehacer || d.origen === 'manual') || de(asignadas, p).some((a) => a.equipo);
  // Si la organización ya puso a alguien en esos puestos, no hay lugar para la regla completa.
  const pedidos = regla.flatMap((r) => r.puestos);
  const entra = (p) => ROLES.every((rol) => de(asignadas, p).filter((a) => a.rol === rol).length
    + pedidos.filter((x) => x.rol === rol).reduce((n, x) => n + x.cantidad, 0) <= CUERPO_ARBITRAL[rol]);

  const definidos = todos.filter((p) => p.equipoLocal && p.equipoVisitante);
  const libres = definidos.filter((p) => !intocable(p));
  const aCubrir = libres.filter(entra);
  const pisa = new Set(aCubrir.map((p) => String(p._id)));

  // Un equipo puede jugar o arbitrar otra categoría a la misma hora.
  const [agenda, otras] = await Promise.all([
    Partido.find({ $or: [{ equipoLocal: { $in: equipos } }, { equipoVisitante: { $in: equipos } }], estado: { $in: POR_JUGAR }, fechaConfirmada: { $ne: false } }).select(CAMPOS_AGENDA).lean(),
    DesignacionArbitral.find({ equipo: { $in: equipos } }).populate('partido', `${CAMPOS_AGENDA} fase`).lean(),
  ]);
  const yaDesignados = otras
    .filter((d) => d.partido && !pisa.has(String(d.partido._id)))
    // Lo de otra fase ocupa el horario, pero no cuenta para repartir parejo en ésta.
    .map((d) => ({ equipo: d.equipo, partido: d.partido, personas: String(d.partido.fase) === String(faseId) ? personasDe(d.puestos) : 0 }));
  const { elegidos, sinCubrir } = repartirEquipos({ partidos: aCubrir, equipos, regla, agenda, yaDesignados, margen: await margenEntrePartidos(aCubrir) });

  await DesignacionArbitral.deleteMany({ partido: { $in: aCubrir.map((p) => p._id) } });
  if (elegidos.length) {
    await DesignacionArbitral.insertMany(elegidos.map(({ partido, equipo, puestos }) => ({ partido: partido._id, equipo, puestos, origen: 'sorteo', creadoPor: uid })));
  }
  // Un solo aviso por equipo: en una liga le tocan varios partidos.
  const cuantos = new Map();
  elegidos.forEach(({ equipo }) => cuantos.set(equipo, (cuantos.get(equipo) ?? 0) + 1));
  for (const [equipo, n] of cuantos) {
    avisarEquipo(equipo, {
      titulo: n === 1 ? 'A tu equipo le toca arbitrar 1 partido' : `A tu equipo le toca arbitrar ${n} partidos`,
      mensaje: `Salió del sorteo de ${fase.nombre}. Elegí quién va a cada uno.`.slice(0, 500),
    }, { uid, entidadId: faseId });
  }
  return {
    cubiertos: aCubrir.length - sinCubrir.length,
    sinCubrir: sinCubrir.length + (libres.length - aCubrir.length),
    sinCambios: definidos.length - libres.length,
    porDefinir: todos.length - definidos.length,
  };
}

// --- Lo que decide el equipo ---

/** Con quién cuenta el equipo: su plantel vigente y su staff. Sin cuenta no se puede asignar a nadie. */
async function genteDelEquipo(equipoId) {
  const [plantel, equipo, miembros] = await Promise.all([
    plantelVigenteEn(equipoId, new Date()),
    Equipo.findById(equipoId).select('creadoPor administradores').lean(),
    MiembroEquipo.find({ equipo: equipoId, estado: 'activo' }).select('usuarioId').lean(),
  ]);
  const jugadores = await Jugador.find({ _id: { $in: plantel } }).select('nombre userId').lean();
  const uids = [...new Set([equipo?.creadoPor, ...(equipo?.administradores ?? []), ...miembros.map((m) => m.usuarioId), ...jugadores.map((j) => j.userId)].filter(Boolean).map(String))];
  const usuarios = await Usuario.find({ _id: { $in: uids } }).select('nombre').lean();
  const deFicha = new Map(jugadores.filter((j) => j.userId).map((j) => [String(j.userId), j.nombre]));
  return {
    candidatos: usuarios.map((u) => ({ usuarioId: String(u._id), nombre: deFicha.get(String(u._id)) || u.nombre || 'Sin nombre' }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre)),
    sinCuenta: jugadores.filter((j) => !j.userId).map((j) => j.nombre).filter(Boolean).sort((a, b) => a.localeCompare(b)),
  };
}

const partidoVisible = (p) => ({
  _id: String(p._id), fecha: p.fecha, fechaConfirmada: p.fechaConfirmada !== false, estado: p.estado,
  local: p.equipoLocal?.nombre ?? null, visitante: p.equipoVisitante?.nombre ?? null,
  competencia: p.competencia?.nombre ?? null, sede: p.sede?.nombre ?? p.ubicacion ?? null, cancha: p.cancha ?? null,
});
export const CAMPOS_VISIBLES = 'categoria fecha fechaConfirmada estado equipoLocal equipoVisitante competencia sede ubicacion cancha fase actividad';
export const POBLAR_VISIBLES = [
  { path: 'equipoLocal', select: 'nombre' }, { path: 'equipoVisitante', select: 'nombre' },
  { path: 'competencia', select: 'nombre' }, { path: 'sede', select: 'nombre' },
];
export { partidoVisible };

/** Partidos por jugar que tienen que arbitrar estos equipos, con quién va a cada puesto. */
export async function pendientesDeEquipos(equipoIds) {
  const designaciones = await DesignacionArbitral.find({ equipo: { $in: equipoIds } })
    .populate('equipo', 'nombre escudo')
    .populate({ path: 'partido', select: CAMPOS_VISIBLES, populate: POBLAR_VISIBLES })
    .lean();
  const abiertas = designaciones.filter((d) => d.equipo && d.partido && POR_JUGAR.includes(d.partido.estado));
  const asignadas = await AsignacionPartido.find({ partido: { $in: abiertas.map((d) => d.partido._id) }, equipo: { $in: equipoIds }, estado: 'activa' })
    .sort({ createdAt: 1 }).populate('usuarioId', 'nombre').lean();
  return abiertas
    .sort((a, b) => (a.partido.fechaConfirmada === false) - (b.partido.fechaConfirmada === false) || new Date(a.partido.fecha) - new Date(b.partido.fecha))
    .map((d) => {
      const suyas = asignadas.filter((a) => String(a.partido) === String(d.partido._id) && String(a.equipo) === String(d.equipo._id));
      return {
        _id: String(d._id),
        equipo: { _id: String(d.equipo._id), nombre: d.equipo.nombre },
        partido: partidoVisible(d.partido),
        puestos: d.puestos.map(({ rol, cantidad }) => ({
          rol,
          puesto: NOMBRE_ROL_PARTIDO[rol],
          cantidad,
          personas: suyas.filter((a) => a.rol === rol && a.usuarioId).map((a) => ({ usuarioId: String(a.usuarioId._id), nombre: a.usuarioId.nombre || 'Sin nombre' })),
        })),
      };
    });
}

/** Equipos en los que esta persona juega hoy. */
export async function equiposDondeJuega(uid) {
  const fichas = await Jugador.find({ userId: String(uid) }).distinct('_id');
  if (!fichas.length) return [];
  const ahora = new Date();
  return (await JugadorEquipo.find({
    jugador: { $in: fichas }, estado: 'aceptado',
    $and: [{ $or: [{ desde: null }, { desde: { $lte: ahora } }] }, { $or: [{ hasta: null }, { hasta: { $gte: ahora } }] }],
  }).distinct('equipo')).map(String);
}

export async function arbitrajeDelEquipo({ equipoId, uid, rol }) {
  const puedeElegir = await hasTeamPermission({ equipoId, usuarioId: uid, rolGlobal: rol, permission: PERMISO_EQUIPO });
  if (!puedeElegir && !(await equiposDondeJuega(uid)).includes(String(equipoId))
    && !(await MiembroEquipo.exists({ equipo: equipoId, usuarioId: uid, estado: 'activo' }))) {
    throw new DesignacionError(403, 'No sos parte de este equipo');
  }
  const [designaciones, gente] = await Promise.all([
    pendientesDeEquipos([equipoId]), puedeElegir ? genteDelEquipo(equipoId) : { candidatos: [], sinCuenta: [] },
  ]);
  return { puedeElegir, designaciones, ...gente };
}

async function designacionAbierta(id) {
  const d = mongoose.isValidObjectId(id) ? await DesignacionArbitral.findById(id).lean() : null;
  const partido = d && await Partido.findById(d.partido).select(CAMPOS_AGENDA).lean();
  if (!partido) throw new DesignacionError(404, 'Esa designación ya no existe');
  if (!POR_JUGAR.includes(partido.estado)) throw new DesignacionError(409, 'Ese partido ya no se puede cambiar');
  return { d, partido };
}

/** Nadie ocupa dos puestos de árbitro en el mismo partido, ni dos veces el mismo. */
const ocupado = (otras, { rol, usuarioId }) => otras.some((a) => a.usuarioId === usuarioId
  && (a.rol === rol || (ROLES_ARBITRO.includes(a.rol) && ROLES_ARBITRO.includes(rol))));

/** El staff deja elegida a la gente del equipo tal como viene. Puede quedar un puesto sin cubrir. */
export async function elegirPersonas({ id, personas, uid, rol: rolGlobal }) {
  const { d, partido } = await designacionAbierta(id);
  if (!(await hasTeamPermission({ equipoId: String(d.equipo), usuarioId: uid, rolGlobal, permission: PERMISO_EQUIPO }))) {
    throw new DesignacionError(403, 'No tenés permiso para elegir quién arbitra por el equipo');
  }
  if (!Array.isArray(personas) || personas.length > personasDe(d.puestos)) throw new DesignacionError(400, 'Hay más personas que lugares');
  const pedidas = personas.map((p) => ({ rol: p?.rol, usuarioId: String(p?.usuarioId ?? '') }));
  const { candidatos } = await genteDelEquipo(String(d.equipo));
  const deAntes = await AsignacionPartido.find({ partido: d.partido, estado: 'activa', rol: { $in: ROLES } }).lean();
  const suyas = deAntes.filter((a) => String(a.equipo) === String(d.equipo));
  const validos = new Set([...candidatos.map((c) => c.usuarioId), ...suyas.map((a) => a.usuarioId)]);
  const tomados = deAntes.filter((a) => !suyas.includes(a));
  for (const p of pedidas) {
    if (!validos.has(p.usuarioId)) throw new DesignacionError(400, 'Alguna de las personas no es del equipo');
    if (ocupado(tomados, p)) throw new DesignacionError(400, 'Una persona no puede ocupar dos puestos de árbitro en el mismo partido');
    tomados.push(p);
  }
  for (const rol of new Set(pedidas.map((p) => p.rol))) {
    if (pedidas.filter((p) => p.rol === rol).length > (d.puestos.find((p) => p.rol === rol)?.cantidad ?? 0)) throw new DesignacionError(400, 'Hay más personas que lugares en un puesto');
  }
  const impedimento = await impedimentoDeJornada({ partidos: [d.partido], personas: [...new Set(pedidas.map((p) => p.usuarioId))], sinContar: suyas.map((a) => a._id) });
  if (impedimento) throw new DesignacionError(409, impedimento);
  const clave = (a) => `${a.rol}:${a.usuarioId}`;
  const estaban = new Set(suyas.map(clave));
  const quedan = new Set(pedidas.map(clave));
  await AsignacionPartido.deleteMany({ _id: { $in: suyas.filter((a) => !quedan.has(clave(a))).map((a) => a._id) } });
  const nuevas = pedidas.filter((p) => !estaban.has(clave(p)));
  if (nuevas.length) {
    await AsignacionPartido.create(nuevas.map((p) => ({ ...p, partido: d.partido, equipo: d.equipo, creadoPor: uid, ...ventanaDeAcceso(partido.fecha) })), { ordered: true });
  }
  avisarAsignados({ partido, nuevos: nuevas, uid });
  return partido;
}

/** Un jugador se anota solo en un lugar libre. */
export async function anotarse({ id, rol, uid }) {
  const { d, partido } = await designacionAbierta(id);
  const { candidatos } = await genteDelEquipo(String(d.equipo));
  if (!candidatos.some((c) => c.usuarioId === uid)) throw new DesignacionError(403, 'No sos parte de este equipo');
  const cantidad = d.puestos.find((p) => p.rol === rol)?.cantidad ?? 0;
  if (!cantidad) throw new DesignacionError(400, 'Ese puesto no lo pone tu equipo');
  const lleno = new DesignacionError(409, 'Ese lugar ya lo tomó otra persona');
  const enElPartido = await AsignacionPartido.find({ partido: d.partido, estado: 'activa', rol: { $in: ROLES } }).lean();
  if (ocupado(enElPartido, { rol, usuarioId: uid })) throw new DesignacionError(409, 'Ya tenés un puesto en ese partido');
  const impedimento = await impedimentoDeJornada({ partidos: [d.partido], personas: [uid] });
  if (impedimento) throw new DesignacionError(409, impedimento);
  const delPuesto = { partido: d.partido, equipo: d.equipo, rol, estado: 'activa' };
  if (await AsignacionPartido.countDocuments(delPuesto) >= cantidad) throw lleno;
  const mia = await AsignacionPartido.create({ usuarioId: uid, rol, partido: d.partido, equipo: d.equipo, creadoPor: uid, ...ventanaDeAcceso(partido.fecha) });
  // Dos personas a la vez por el último lugar: se queda la que entró primero.
  const primeras = await AsignacionPartido.find(delPuesto).sort({ _id: 1 }).limit(cantidad).select('_id').lean();
  if (!primeras.some((a) => String(a._id) === String(mia._id))) {
    await mia.deleteOne();
    throw lleno;
  }
}

/** Se baja de lo que tomó por el equipo. Lo que le asignó la organización lo cambia la organización. */
export async function bajarse({ id, uid }) {
  const { d } = await designacionAbierta(id);
  const { deletedCount } = await AsignacionPartido.deleteMany({ partido: d.partido, equipo: d.equipo, usuarioId: uid });
  if (!deletedCount) throw new DesignacionError(404, 'No estabas anotado en ese partido');
  avisarSinBloquear(async () => {
    const usuario = await Usuario.findById(uid).select('nombre').lean();
    await crear(await adminsDelEquipo(d.equipo, PERMISO_EQUIPO), {
      tipo: 'arbitraje-equipo', titulo: `${usuario?.nombre || 'Alguien'} se bajó de arbitrar`.slice(0, 160), mensaje: 'Quedó un lugar sin cubrir. Elegí a otra persona.',
      link: '/competencias?ver=arbitraje', app: 'dt', entidad: 'partido', entidadId: d.partido, excluir: [uid],
    });
  });
}
