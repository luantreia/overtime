// services/altaGuiadaService.js
//
// Alta guiada: abre una temporada (de una liga nueva o de una existente) con sus fases, equipos y,
// si se pide, los partidos. Es todo o nada: si un paso falla no queda una liga a medio armar.
//
// Inscripción: el equipo afiliado a la organización o que ya jugó esa liga entra directo y se le
// avisa (puede bajarse hasta que empiece). El resto recibe una solicitud y se suma cuando la acepta;
// también quien cortó su afiliación, aunque haya jugado antes.
import mongoose from 'mongoose';
import Organizacion from '../models/Organizacion.js';
import Competencia from '../models/Competencia/Competencia.js';
import Temporada from '../models/Competencia/Temporada.js';
import Fase from '../models/Competencia/Fase.js';
import Equipo from '../models/Equipo/Equipo.js';
import EquipoCompetencia from '../models/Equipo/EquipoCompetencia.js';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import ParticipacionFase from '../models/Equipo/ParticipacionFase.js';
import SolicitudEdicion from '../models/SolicitudEdicion.js';
import { hasOrgPermission } from './orgPermissionService.js';
import { hasCompetenciaPermission } from './competenciaPermissionService.js';
import { StandingsService } from './StandingsService.js';
import { crearFixture } from './fixtureService.js';
import { divisionesParaLaSiguiente, tieneQueEsperar } from './movimientosService.js';
import { sortearFase } from './designacionArbitralService.js';
import { crear as crearAviso, avisarSinBloquear, adminsDelEquipo } from './notificacionService.js';
import { textoSolicitudPendiente } from '../utils/avisosPuros.js';
import { reconocerEquipos } from './reconocerEquiposService.js';
import { esNueva } from './reconocimientoService.js';
import { hasTeamPermission } from './teamPermissionService.js';
import { equiposAfiliados } from './afiliacionService.js';
import { crearCertamen, exigirCategoriaLibre, exigirMismoTipo, ordenarCategorias } from './certamenService.js';
import Certamen from '../models/Competencia/Certamen.js';
import { shuffleArray } from '../utils/helpers.js';
import {
  AltaGuiadaError, leerPedido, ordenarFases, fasesDeFormato, fasesCopiadas, preguntaClasificados,
  validarZonas, validarParaFixture,
} from '../utils/altaGuiadaPura.js';

// Un doble clic no puede abrir dos temporadas. El backend corre en una sola instancia, igual que
// el lock de generar-fixture.
const enCurso = new Set();
const sinDistinguirMayusculas = { locale: 'es', strength: 2 };

/** Equipos que entran sin confirmar: los que ya jugaron la liga y los afiliados directos a la organización. */
async function equiposDirectos({ competenciaId, organizacionId }, session = null) {
  const jugaron = competenciaId ? await equiposConocidos(competenciaId, session) : new Set();
  const { activos, cortados } = organizacionId ? await equiposAfiliados(organizacionId, session) : { activos: new Set(), cortados: new Set() };
  return new Set([...jugaron, ...activos].filter((e) => !cortados.has(e)));
}

/** Equipos que ya jugaron la liga: estuvieron en alguna temporada o tienen el vínculo aceptado. */
async function equiposConocidos(competenciaId, session = null) {
  const temporadas = await Temporada.find({ competencia: competenciaId }).select('_id').session(session).lean();
  // En serie: dentro de una transacción Mongo no admite consultas en paralelo.
  const pts = await ParticipacionTemporada.distinct('equipo', { temporada: { $in: temporadas.map((t) => t._id) }, estado: 'activo' }).session(session);
  const vinculos = await EquipoCompetencia.distinct('equipo', { competencia: competenciaId, estado: 'aceptado' }).session(session);
  return new Set([...pts, ...vinculos].map(String));
}

/**
 * En una organización nueva sólo juegan equipos que aceptaron: si no, cualquiera abre una y le carga
 * partidos a quien quiera. `paraJugar`: ya tienen que estar inscriptos; si no, que puedan entrar directo.
 */
export async function exigirConsentimiento({ competenciaId, equipos, uid, rol, paraJugar = false }) {
  if (rol === 'admin' || !competenciaId) return;
  const { organizacion } = (await Competencia.findById(competenciaId).select('organizacion').lean()) ?? {};
  if (!organizacion || !(await esNueva(organizacion))) return;
  const aceptaron = paraJugar ? await equiposConocidos(competenciaId) : await equiposDirectos({ competenciaId, organizacionId: organizacion });
  for (const equipo of equipos.filter(Boolean).map(String)) {
    if (aceptaron.has(equipo)) continue;
    if (!paraJugar && await hasTeamPermission({ equipoId: equipo, usuarioId: uid, rolGlobal: rol, permission: 'team.*' })) continue;
    throw new AltaGuiadaError(409, paraJugar
      ? 'Ese equipo no está inscripto en la competencia. Mandale una invitación y esperá a que acepte.'
      : 'Tu organización es nueva: mandale una invitación al equipo para que acepte entrar.', 'FALTA_ACEPTAR');
  }
}

async function exigirPermiso({ competenciaId, organizacionId, usuarioId, rolGlobal }) {
  const permitido = competenciaId
    ? (await Promise.all(['events.manage', 'teams.manage'].map((permission) =>
        hasCompetenciaPermission({ competenciaId, usuarioId, rolGlobal, permission })))).every(Boolean)
    : await hasOrgPermission({ organizacionId, usuarioId, rolGlobal, permission: 'events.create' });
  if (!permitido) throw new AltaGuiadaError(403, 'No tenés permiso para armar esta liga. Pedíselo a un admin de la organización.');
}

/**
 * Con qué división seguiría cada equipo. Si el último torneo tiene reglas de ascenso, sale de ellas; si
 * no, es la última que jugó, corregida por la promoción si se jugó. `tablaAbierta`: el nombre del
 * torneo, si salió de una tabla que todavía puede cambiar.
 */
async function zonasParaRepetir(fases) {
  const zonas = new Map();
  const ordenadas = ordenarFases(fases);
  const ultimo = ordenadas.filter((f) => f.tipo === 'liga').at(-1);
  const segunReglas = ultimo?.configuracion?.movimientos ? await divisionesParaLaSiguiente(ultimo._id) : null;
  if (segunReglas?.equipos.length) {
    for (const { equipo, ...e } of segunReglas.equipos) zonas.set(equipo, e);
    return { zonas, tablaAbierta: segunReglas.confirmado || segunReglas.tablaCerrada ? null : ultimo.nombre };
  }
  const conZona = await ParticipacionFase.find({ fase: { $in: fases.map((f) => f._id) } })
    .select('fase grupo division participacionTemporada')
    .populate('participacionTemporada', 'equipo')
    .lean();
  for (const f of ordenadas) {
    if (f.tipo !== ordenadas[0]?.tipo) continue;
    for (const pf of conZona) {
      const zona = f.tipo === 'grupo' ? pf.grupo : pf.division;
      if (String(pf.fase) === String(f._id) && zona && pf.participacionTemporada?.equipo) {
        zonas.set(String(pf.participacionTemporada.equipo), { zona, cambio: null });
      }
    }
  }
  const promocion = ordenadas.filter((f) => f.tipo === 'promocion').at(-1);
  if (promocion && ordenadas[0]?.tipo === 'liga') {
    const sugeridas = await StandingsService.sugerirDivisionesPostPromocion(promocion._id).catch(() => []);
    for (const s of sugeridas) {
      if (!s.divisionSugerida || s.divisionSugerida === s.divisionActual) continue;
      zonas.set(String(s.equipoId), { zona: s.divisionSugerida, cambio: s.divisionSugerida < s.divisionActual ? 'asciende' : 'desciende' });
    }
  }
  return { zonas, tablaAbierta: null };
}

/** Lo que necesita el asistente para abrir otra temporada de una liga. */
export async function datosParaAlta({ competenciaId, usuarioId, rolGlobal }) {
  const competencia = await Competencia.findById(competenciaId).select('nombre modalidad categoria tipo organizacion').lean();
  if (!competencia) throw new AltaGuiadaError(404, 'No encontramos esa liga.');
  await exigirPermiso({ competenciaId, usuarioId, rolGlobal });

  const temporadas = await Temporada.find({ competencia: competenciaId })
    .select('nombre estado fechaInicio fechaFin createdAt').lean();
  temporadas.sort((a, b) => new Date(b.fechaInicio ?? b.createdAt) - new Date(a.fechaInicio ?? a.createdAt));

  const ids = temporadas.map((t) => t._id);
  const [fases, participaciones, directos] = await Promise.all([
    Fase.find({ temporada: { $in: ids } }).sort({ orden: 1, createdAt: 1 }).lean(),
    ParticipacionTemporada.find({ temporada: { $in: ids }, estado: 'activo' }).select('equipo temporada').lean(),
    equiposDirectos({ competenciaId, organizacionId: competencia.organizacion }),
  ]);
  const equipos = await Equipo.find({ _id: { $in: [...directos] } }).select('nombre escudo verificado').sort({ nombre: 1 }).lean();

  // La última que tiene fases y equipos: una temporada recién abierta y vacía no sirve de modelo.
  const base = temporadas.find((t) =>
    fases.some((f) => String(f.temporada) === String(t._id)) && participaciones.some((p) => String(p.temporada) === String(t._id)));
  let anterior = null;
  if (base) {
    const deBase = fases.filter((f) => String(f.temporada) === String(base._id));
    const ordenadas = ordenarFases(deBase);
    const { zonas, tablaAbierta } = await zonasParaRepetir(deBase);
    const enBase = new Set(participaciones.filter((p) => String(p.temporada) === String(base._id)).map((p) => String(p.equipo)));
    // En el orden de `equipos` (por nombre), sin los que ya no existen ni los que ahora necesitan invitación.
    const jugaron = equipos.map((e) => String(e._id)).filter((e) => enBase.has(e) && !zonas.get(e)?.noSigue);
    anterior = {
      _id: base._id,
      nombre: base.nombre,
      fases: ordenadas.map((f) => ({ nombre: f.nombre, tipo: f.tipo })),
      preguntaClasificados: preguntaClasificados(ordenadas),
      clasifican: ordenadas[0]?.configuracion?.progresion?.clasificanDirecto ?? 0,
      tablaAbierta,
      equipos: jugaron.map((equipo) => ({ equipo, zona: null, cambio: null, ...zonas.get(equipo) })),
    };
  }
  return { competencia, temporadas: temporadas.map((t) => t.nombre), anterior, equipos };
}

/** Lo que necesita el asistente para la próxima edición: los datos de cada categoría que puede armar. */
export async function datosParaEdicion({ certamenId, usuarioId, rolGlobal }) {
  const certamen = await Certamen.findById(certamenId).select('nombre tipo organizacion').lean();
  if (!certamen) throw new AltaGuiadaError(404, 'No encontramos esa competencia.');
  const suyas = ordenarCategorias(await Competencia.find({ certamen: certamenId }).select('modalidad categoria').lean());
  const categorias = [];
  for (const c of suyas) {
    try {
      categorias.push(await datosParaAlta({ competenciaId: String(c._id), usuarioId, rolGlobal }));
    } catch (error) {
      if (error.status !== 403) throw error;
    }
  }
  if (!categorias.length) throw new AltaGuiadaError(403, 'No tenés permiso para armar esta competencia. Pedíselo a un admin de la organización.');
  // Las que existen pero no maneja: no se ofrecen como nuevas.
  const ajenas = suyas.filter((c) => !categorias.some((d) => String(d.competencia._id) === String(c._id)))
    .map(({ modalidad, categoria }) => ({ modalidad, categoria }));
  // Se proponen las que se jugaron la última vez, no una que se dejó de hacer hace años.
  const ultima = await Temporada.findOne({ competencia: { $in: suyas.map((c) => c._id) } }).sort({ fechaInicio: -1, createdAt: -1 }).select('nombre').lean();
  return {
    certamen,
    ajenas,
    categorias: categorias.map((c) => ({ ...c, enUltima: !ultima || c.temporadas.includes(ultima.nombre) })),
  };
}

async function crearFases({ plan, temporadaId, uid, session }) {
  const ids = plan.map(() => new mongoose.Types.ObjectId());
  const en = (i) => (Number.isInteger(i) ? ids[i] : undefined);
  const docs = plan.map(({ clasifican, destino, destinoPerdedores, origenA, origenB, configuracion, ...f }, i) => {
    const previa = configuracion?.progresion ?? {};
    return new Fase({
      ...f,
      _id: ids[i],
      temporada: temporadaId,
      orden: i,
      estado: 'programada',
      configuracion: {
        ...configuracion,
        progresion: {
          ...previa,
          clasificanDirecto: clasifican ?? previa.clasificanDirecto ?? 0,
          destinoGanadores: en(destino),
          destinoPerdedores: en(destinoPerdedores),
        },
      },
      faseOrigenA: en(origenA),
      faseOrigenB: en(origenB),
      creadoPor: uid,
      administradores: [uid],
    });
  });
  for (const doc of docs) await doc.save({ session });
  return docs;
}

export async function crearAltaGuiada({ body, usuarioId, rolGlobal }) {
  const pedido = leerPedido(body);
  const { competenciaId, nueva, temporada, equipos } = pedido;
  await exigirPermiso({ competenciaId, organizacionId: nueva?.organizacion, usuarioId, rolGlobal });

  const clave = competenciaId ?? `org:${nueva.organizacion}`;
  if (enCurso.has(clave)) throw new AltaGuiadaError(409, 'Ya se está creando. Esperá unos segundos.', 'EN_CURSO');
  enCurso.add(clave);
  const session = await mongoose.startSession();
  try {
    let salida;
    // withTransaction puede repetir el bloque: todo lo que se arma vive adentro.
    await session.withTransaction(async () => { salida = await guardar({ pedido, usuarioId, session }); });
    avisar({ ...salida, equipos, temporada, usuarioId });
    return {
      competenciaId: salida.competencia._id,
      temporadaId: salida.temporadaId,
      inscriptos: salida.directos.length,
      invitados: salida.invitados.length,
      partidos: salida.partidos,
    };
  } finally {
    enCurso.delete(clave);
    await session.endSession();
  }
}

const MAX_CATEGORIAS = 8;

/**
 * Abre una edición con varias categorías. Todas o ninguna: si una falla, no queda nada a medias.
 * Body: { certamenId | certamen: { organizacion, nombre, tipo }, temporada, categorias: [...] }, donde
 * cada categoría lleva `competenciaId` (una que ya existe) o `modalidad` y `categoria`, más lo mismo
 * que el alta de una liga: copiarDe o formato, clasifican, equipos y generarFixture.
 */
export async function crearAltaEdicion({ body = {}, usuarioId, rolGlobal }) {
  if (!Array.isArray(body.categorias) || !body.categorias.length) throw new AltaGuiadaError(400, 'Elegí al menos una categoría.');
  if (body.categorias.length > MAX_CATEGORIAS) throw new AltaGuiadaError(400, 'Hay categorías de más.');

  let certamen = null;
  if (body.certamenId) {
    certamen = mongoose.isObjectIdOrHexString(body.certamenId) ? await Certamen.findById(body.certamenId).lean() : null;
    if (!certamen) throw new AltaGuiadaError(404, 'No encontramos esa competencia.');
  }
  const base = certamen ?? body.certamen ?? {};
  const nombre = typeof base.nombre === 'string' ? base.nombre.trim() : '';
  if (!nombre) throw new AltaGuiadaError(400, 'Ponele un nombre a la competencia.');
  const organizacion = String(base.organizacion ?? '');
  const tipo = base.tipo === 'torneo' ? 'torneo' : 'liga';

  const existentes = await Competencia.find({ _id: { $in: body.categorias.map((c) => c?.competenciaId).filter((v) => mongoose.isObjectIdOrHexString(v)) } })
    .select('certamen modalidad categoria').lean();
  const pedidos = body.categorias.map((c) => {
    const ya = c?.competenciaId ? existentes.find((e) => String(e._id) === c.competenciaId) : null;
    if (c?.competenciaId && (!ya || !certamen || String(ya.certamen) !== String(certamen._id))) {
      throw new AltaGuiadaError(400, 'Hay una categoría que no es de esta competencia.');
    }
    const { modalidad, categoria } = ya ?? c ?? {};
    const etiqueta = `${modalidad} ${categoria}`;
    return { etiqueta, pedido: enCategoria(etiqueta, () => leerPedido({
      ...c,
      temporada: body.temporada,
      competencia: { organizacion, nombre: `${nombre} ${etiqueta}`, modalidad, categoria, tipo },
    })) };
  });
  if (new Set(pedidos.map((p) => p.etiqueta)).size !== pedidos.length) throw new AltaGuiadaError(400, 'Hay una categoría repetida.');

  for (const { pedido: p } of pedidos) if (p.competenciaId) await exigirPermiso({ competenciaId: p.competenciaId, usuarioId, rolGlobal });
  if (!certamen || pedidos.some(({ pedido: p }) => p.nueva)) await exigirPermiso({ organizacionId: organizacion, usuarioId, rolGlobal });

  const claves = [certamen ? `certamen:${certamen._id}` : `org:${organizacion}`, ...pedidos.flatMap(({ pedido: p }) => p.competenciaId ?? [])];
  if (claves.some((c) => enCurso.has(c))) throw new AltaGuiadaError(409, 'Ya se está creando. Esperá unos segundos.', 'EN_CURSO');
  claves.forEach((c) => enCurso.add(c));
  const session = await mongoose.startSession();
  try {
    let salidas;
    let certamenId;
    await session.withTransaction(async () => {
      certamenId = certamen?._id ?? (await crearCertamen({ organizacion, nombre, tipo, creadoPor: usuarioId }, session))._id;
      salidas = [];
      for (const { etiqueta, pedido } of pedidos) {
        try {
          salidas.push(await guardar({ pedido, usuarioId, session, certamenId }));
        } catch (error) {
          throw conCategoria(etiqueta, error);
        }
      }
    });
    salidas.forEach((s, i) => avisar({ ...s, temporada: pedidos[i].pedido.temporada, usuarioId }));
    return {
      certamenId,
      categorias: salidas.map((s, i) => ({
        competenciaId: s.competencia._id,
        temporadaId: s.temporadaId,
        nombre: pedidos[i].etiqueta,
        inscriptos: s.directos.length,
        invitados: s.invitados.length,
        partidos: s.partidos,
      })),
    };
  } finally {
    claves.forEach((c) => enCurso.delete(c));
    await session.endSession();
  }
}

/** Dice en qué categoría está el problema. Los errores de Mongo se dejan como vienen: la transacción los reintenta. */
const conCategoria = (etiqueta, error) => {
  if (error.status) error.message = `${etiqueta}: ${error.message}`;
  return error;
};
const enCategoria = (etiqueta, fn) => {
  try { return fn(); } catch (error) { throw conCategoria(etiqueta, error); }
};

/**
 * Al aceptar la invitación, suma el equipo a la fase con la que arranca la temporada.
 * @returns {Promise<string|undefined>} por qué no entró, si el torneo ya empezó y tiene que esperar
 */
export async function sumarAFaseInicial({ participacion, faseId, zona, session }) {
  if (!mongoose.isValidObjectId(faseId)) return;
  const fase = await Fase.findOne({ _id: faseId, temporada: participacion.temporada }).select('tipo estado').session(session).lean();
  // Si la fase se borró o ya terminó, queda inscripto en la temporada y la organización decide.
  if (!fase || fase.estado === 'finalizada') return;
  const espera = await tieneQueEsperar({ faseId: fase._id, participacionTemporada: participacion._id, session });
  if (espera) return espera;
  const valor = typeof zona === 'string' ? zona.trim().slice(0, 40) || null : null;
  await ParticipacionFase.create([{
    participacionTemporada: participacion._id,
    fase: fase._id,
    grupo: fase.tipo === 'grupo' ? valor : null,
    division: fase.tipo === 'liga' ? valor : null,
  }], { session });
}

async function guardar({ pedido, usuarioId, session, certamenId = null }) {
  const { competenciaId, nueva, temporada, copiarDe, formato, clasifican, torneos, movimientos, equipos, generarFixture } = pedido;

  // Una LoD no lleva equipos ni fases: sus modalidades se suman con altaLod.
  if (certamenId) await exigirMismoTipo({ certamenId, rankedEnabled: false }, session);

  let competencia;
  if (competenciaId) {
    competencia = await Competencia.findById(competenciaId).session(session);
    if (!competencia) throw new AltaGuiadaError(404, 'No encontramos esa liga.');
    const repetida = await Temporada.findOne({ competencia: competenciaId, nombre: temporada.nombre })
      .collation(sinDistinguirMayusculas).session(session).lean();
    if (repetida) throw new AltaGuiadaError(409, `Esta liga ya tiene una temporada "${temporada.nombre}".`, 'TEMPORADA_REPETIDA');
  } else {
    if (!(await Organizacion.exists({ _id: nueva.organizacion }).session(session))) throw new AltaGuiadaError(404, 'No encontramos la organización.');
    if (certamenId) await exigirCategoriaLibre({ certamenId, ...nueva }, session);
    const repetida = await Competencia.findOne({ organizacion: nueva.organizacion, nombre: nueva.nombre })
      .collation(sinDistinguirMayusculas).session(session).lean();
    if (repetida) throw new AltaGuiadaError(409, `Ya tenés una liga que se llama "${nueva.nombre}".`, 'LIGA_REPETIDA');
    competencia = new Competencia({
      ...nueva,
      certamen: certamenId,
      fechaInicio: temporada.fechaInicio,
      fechaFin: temporada.fechaFin,
      creadoPor: usuarioId,
      administradores: [usuarioId],
    });
    await competencia.save({ session });
  }

  // Se mira antes de crear la temporada nueva; los equipos tampoco cambian nada acá.
  const entranDirecto = await equiposDirectos({ competenciaId, organizacionId: competencia.organizacion }, session);
  const enBase = await Equipo.find({ _id: { $in: equipos.map((e) => e.equipo) } }).select('_id').session(session).lean();
  if (enBase.length !== equipos.length) throw new AltaGuiadaError(400, 'Hay un equipo que ya no existe. Volvé a elegir los equipos.');

  let plan;
  if (copiarDe) {
    if (!(await Temporada.exists({ _id: copiarDe, competencia: competenciaId }).session(session))) {
      throw new AltaGuiadaError(400, 'La temporada a repetir no es de esta liga.');
    }
    const viejas = await Fase.find({ temporada: copiarDe }).sort({ orden: 1, createdAt: 1 }).session(session).lean();
    if (!viejas.length) throw new AltaGuiadaError(400, 'La temporada a repetir no tiene fases.');
    plan = fasesCopiadas(viejas, clasifican);
  } else {
    if (formato.endsWith('_playoff') && clasifican < 1) throw new AltaGuiadaError(400, 'Elegí cuántos pasan a playoffs.');
    plan = fasesDeFormato(formato, clasifican, { torneos, movimientos });
  }
  validarZonas(plan[0].tipo, equipos);

  const [nuevaTemporada] = await Temporada.create([{
    competencia: competencia._id, ...temporada, creadoPor: usuarioId, administradores: [usuarioId],
  }], { session });
  const fases = await crearFases({ plan, temporadaId: nuevaTemporada._id, uid: usuarioId, session });
  const primera = fases[0];

  const directos = equipos.filter((e) => entranDirecto.has(e.equipo));
  const invitados = equipos.filter((e) => !entranDirecto.has(e.equipo));

  if (directos.length) {
    await reconocerEquipos({ equipos: directos.map((e) => e.equipo), por: usuarioId, temporada: nuevaTemporada._id, session });
    const pts = await ParticipacionTemporada.insertMany(
      directos.map((e) => ({ equipo: e.equipo, temporada: nuevaTemporada._id, creadoPor: usuarioId })), { session });
    // Sin tabla previa no hay orden deportivo para los cruces: se sortean.
    const sorteo = primera.tipo === 'playoff' ? shuffleArray(directos.map((_, i) => i + 1)) : null;
    await ParticipacionFase.insertMany(pts.map((pt, i) => ({
      participacionTemporada: pt._id,
      fase: primera._id,
      grupo: primera.tipo === 'grupo' ? directos[i].zona : null,
      division: primera.tipo === 'liga' ? directos[i].zona : null,
      seed: sorteo ? sorteo[i] : null,
    })), { session });
  }

  const solicitudes = invitados.length
    ? await SolicitudEdicion.insertMany(invitados.map((e) => ({
        tipo: 'participacion-temporada-crear',
        datosPropuestos: { equipoId: e.equipo, temporadaId: String(nuevaTemporada._id), faseId: String(primera._id), ...(e.zona ? { zona: e.zona } : {}) },
        creadoPor: usuarioId,
      })), { session })
    : [];

  let partidos = 0;
  if (generarFixture) {
    if (!['liga', 'grupo', 'playoff'].includes(primera.tipo)) throw new AltaGuiadaError(400, 'Los partidos de esta fase se cargan a mano.');
    validarParaFixture(primera.tipo === 'playoff' ? directos.map((e) => ({ ...e, zona: null })) : directos);
    partidos = await crearFixture({
      fase: primera, competencia, temporadaId: nuevaTemporada._id, uid: usuarioId, fecha: temporada.fechaInicio, session,
    });
  }
  const arbitraje = primera.configuracion?.arbitraje;
  const faseASortear = partidos && arbitraje?.sortearConFixture && arbitraje.equipos.length ? primera._id : null;
  return { competencia, temporadaId: nuevaTemporada._id, directos, invitados, solicitudes, partidos, faseASortear };
}

function avisar({ competencia, directos, solicitudes, temporada, usuarioId, faseASortear }) {
  // Copiada de una temporada que sorteaba los equipos árbitros junto con el fixture.
  if (faseASortear) avisarSinBloquear(() => sortearFase({ faseId: faseASortear, uid: usuarioId }));
  const liga = competencia.nombre || 'una liga';
  for (const { equipo } of directos) {
    avisarSinBloquear(async () => crearAviso(await adminsDelEquipo(equipo), {
      tipo: 'solicitud-resuelta',
      titulo: `Tu equipo ya está en ${liga}`.slice(0, 160),
      mensaje: `La organización lo inscribió en la temporada ${temporada.nombre}. Si no van a jugar, quien administra el equipo puede tocar «No participamos» hasta que empiece.`,
      link: '/dashboard',
      app: 'dt',
      entidad: 'equipo',
      entidadId: equipo,
      excluir: [usuarioId],
    }));
  }
  for (const s of solicitudes) {
    avisarSinBloquear(async () => crearAviso(await adminsDelEquipo(s.datosPropuestos.equipoId), {
      tipo: 'solicitud-pendiente',
      ...textoSolicitudPendiente(s.tipo),
      titulo: `Invitaron a tu equipo a ${liga}`.slice(0, 160),
      link: '/notificaciones',
      app: 'dt',
      entidad: 'solicitud',
      entidadId: s._id,
      excluir: [usuarioId],
    }));
  }
}
