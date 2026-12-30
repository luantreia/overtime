// services/anfitrionaService.js
//
// La organización que recibe una edición de otra. Opera los partidos de ESA edición: fecha, sede,
// árbitros, planilleros, resultados y reclamos. Equipos, formato, nombre y borrado siguen en la dueña.
import Anfitriona from '../models/Competencia/Anfitriona.js';
import Edicion from '../models/Competencia/Edicion.js';
import '../models/Competencia/Certamen.js';
import Temporada from '../models/Competencia/Temporada.js';
import '../models/Competencia/Competencia.js';
import Fase from '../models/Competencia/Fase.js';
import Organizacion from '../models/Organizacion.js';
import { cadena } from './afiliacionService.js';
import { esAdminDeOrganizacion, hasOrgPermission } from './orgPermissionService.js';
import { adminsDeLaOrganizacion, avisarSinBloquear, crear } from './notificacionService.js';

const DIA = 86400000;
export const DIAS_PARA_RESPONDER = 30;
// Hay temporadas que nadie cierra: el permiso no puede quedar abierto para siempre. El margen da
// tiempo a cargar resultados y resolver reclamos.
export const DIAS_DESPUES_DEL_FIN = 15;

/** Lo que puede hacer en un partido. Falta a propósito `match.gestion`: equipos, fase y formato. */
export const PERMISOS_ANFITRIONA = [
  'match.agenda', 'match.lineup', 'match.sets', 'match.resultado', 'match.stats', 'match.view_private', 'match.video', 'match.broadcast',
];

export class AnfitrionaError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const sigueAbierta = (t, ahora = Date.now()) => t.estado !== 'finalizada'
  && !(t.fechaFin && +new Date(t.fechaFin) + DIAS_DESPUES_DEL_FIN * DIA < ahora);

// --- Permisos ---

export async function temporadaDePartido(partido) {
  if (partido?.temporada) return partido.temporada?._id ?? partido.temporada;
  if (!partido?.fase) return null;
  return (await Fase.findById(partido.fase?._id ?? partido.fase).select('temporada').lean())?.temporada ?? null;
}

/** Organizaciones que hoy operan una temporada. Terminada la edición, ninguna. */
export async function anfitrionasQueOperan(temporadaId) {
  const t = temporadaId && await Temporada.findById(temporadaId).select('edicion estado fechaFin').lean();
  if (!t || !sigueAbierta(t)) return [];
  const de = [{ temporada: t._id }, ...(t.edicion ? [{ edicion: t.edicion }] : [])];
  return (await Anfitriona.find({ estado: 'activa', $or: de }).distinct('anfitriona')).map(String);
}

/** ¿Esta persona opera la temporada por ser de una anfitriona? El rol global se mira antes, afuera. */
export async function operaTemporada({ temporadaId, usuarioId }) {
  if (!usuarioId) return false;
  for (const organizacionId of await anfitrionasQueOperan(temporadaId)) {
    if (await hasOrgPermission({ organizacionId, usuarioId, permission: 'matches.approve' })) return true;
  }
  return false;
}

/** Temporadas abiertas que reciben estas organizaciones. */
export async function temporadasQueReciben(organizacionIds) {
  const filas = await Anfitriona.find({ estado: 'activa', anfitriona: { $in: organizacionIds } }).select('edicion temporada').lean();
  if (!filas.length) return [];
  const temporadas = await Temporada.find({
    $or: [
      { edicion: { $in: filas.map((f) => f.edicion).filter(Boolean) } },
      { _id: { $in: filas.map((f) => f.temporada).filter(Boolean) } },
    ],
  }).select('competencia estado fechaFin').lean();
  return temporadas.filter((t) => sigueAbierta(t));
}

// --- De qué edición se habla ---

const CATEGORIA = 'nombre modalidad categoria organizacion';

/** Con una temporada alcanza: si es parte de una edición, vale para todas sus categorías. */
async function destinoDe(temporadaId) {
  const t = await Temporada.findById(temporadaId).select('nombre edicion competencia').populate('competencia', CATEGORIA).lean();
  if (!t?.competencia?.organizacion) throw new AnfitrionaError(404, 'No encontramos esa temporada.');
  return {
    donde: t.edicion ? { edicion: t.edicion } : { temporada: t._id },
    duenia: String(t.competencia.organizacion),
  };
}

/** Nombre y categorías de la edición (o temporada suelta) de una fila. null = ya no existe. */
async function describir({ edicion, temporada }) {
  const temporadas = await Temporada.find(edicion ? { edicion } : { _id: temporada })
    .select('nombre competencia estado fechaInicio fechaFin').populate('competencia', CATEGORIA).lean();
  const vivas = temporadas.filter((t) => t.competencia);
  if (!vivas.length) return null;
  const e = edicion && await Edicion.findById(edicion).select('nombre certamen').populate('certamen', 'nombre').lean();
  const fechas = vivas.map((t) => t.fechaInicio).filter(Boolean).map((f) => +new Date(f));
  return {
    nombre: e?.certamen ? `${e.certamen.nombre} ${e.nombre}` : `${vivas[0].competencia.nombre} ${vivas[0].nombre}`,
    fechaInicio: fechas.length ? new Date(Math.min(...fechas)) : null,
    abierta: vivas.some((t) => sigueAbierta(t)),
    temporadas: vivas.map((t) => ({
      _id: t._id, competencia: t.competencia._id, modalidad: t.competencia.modalidad, categoria: t.competencia.categoria, abierta: sigueAbierta(t),
    })),
  };
}

const nombreDe = async (id) => (await Organizacion.findById(id).select('nombre').lean())?.nombre ?? 'Una organización';

function avisar(a, aQuien, tipo, texto, excluir) {
  avisarSinBloquear(async () => {
    const [uids, edicion, duenia, anfitriona] = await Promise.all([
      adminsDeLaOrganizacion(a[aQuien]), describir(a), nombreDe(a.duenia), nombreDe(a.anfitriona),
    ]);
    const { titulo, mensaje = '' } = texto({ edicion: edicion?.nombre ?? 'una edición', duenia, anfitriona });
    await crear(uids, {
      tipo, titulo: titulo.slice(0, 160), mensaje, link: aQuien === 'anfitriona' ? '/dashboard' : '/competencias',
      app: 'organizaciones', entidad: 'anfitriona', entidadId: a._id, excluir: [excluir],
    });
  });
}

// --- Nombrar, responder, terminar ---

const administra = (organizacionId, { uid, rol }) => esAdminDeOrganizacion({ organizacionId: String(organizacionId), usuarioId: uid, rolGlobal: rol });
const pendienteVigente = () => ({ estado: 'pendiente', vence: { $gt: new Date() } });

const activar = async (id, uid) => {
  const activa = await Anfitriona.findOneAndUpdate(
    { _id: id, ...pendienteVigente() },
    { $set: { estado: 'activa', respondidaPor: uid, respondidaEn: new Date() } },
    { new: true },
  );
  if (!activa) throw new AnfitrionaError(409, 'Ese pedido ya no está pendiente. Actualizá la página.');
  return activa;
};

export async function nombrar({ temporadaId, anfitriona, uid, rol }) {
  const { donde, duenia } = await destinoDe(temporadaId);
  if (!(await administra(duenia, { uid, rol }))) throw new AnfitrionaError(403, 'La anfitriona la nombra quien administra la organización.');
  const { organizaciones } = await cadena(duenia);
  if (!organizaciones.some((o) => String(o._id) === String(anfitriona))) {
    throw new AnfitrionaError(400, 'Sólo puede ser anfitriona una organización afiliada.');
  }

  const clave = `${donde.edicion ?? donde.temporada}:${anfitriona}`;
  await Anfitriona.updateOne(
    { clave, vigente: true, estado: 'pendiente', vence: { $lte: new Date() } }, { $set: { estado: 'vencida', vigente: false } });
  let nueva;
  try {
    nueva = await Anfitriona.create({ ...donde, duenia, anfitriona, clave, pedidaPor: uid, vence: new Date(Date.now() + DIAS_PARA_RESPONDER * DIA) });
  } catch (error) {
    if (error?.code === 11000) throw new AnfitrionaError(409, 'Ya está nombrada. Actualizá la página.');
    throw error;
  }
  // Quien administra las dos no se pide permiso a sí mismo. El rol global no cuenta como lado propio.
  if (await administra(anfitriona, { uid, rol: null })) return activar(nueva._id, uid);
  avisar(nueva, 'anfitriona', 'anfitriona-pedida', (n) => ({
    titulo: `${n.duenia} te propone ser anfitriona`, mensaje: `${n.edicion}. Aceptalo o rechazalo desde Inicio.`,
  }), uid);
  return nueva;
}

const traer = async (id) => {
  const a = await Anfitriona.findById(id).lean();
  if (!a) throw new AnfitrionaError(404, 'No encontramos ese pedido.');
  return a;
};

export async function responder({ id, acepta, uid, rol }) {
  const a = await traer(id);
  if (!(await administra(a.anfitriona, { uid, rol }))) throw new AnfitrionaError(403, 'Responde quien administra la organización anfitriona.');
  let resultado;
  if (acepta) resultado = await activar(id, uid);
  else {
    resultado = await Anfitriona.findOneAndUpdate(
      { _id: id, ...pendienteVigente() },
      { $set: { estado: 'rechazada', vigente: false, respondidaPor: uid, respondidaEn: new Date() } },
      { new: true },
    );
    if (!resultado) throw new AnfitrionaError(409, 'Ese pedido ya no está pendiente. Actualizá la página.');
  }
  avisar(a, 'duenia', 'anfitriona-resuelta', (n) => ({
    titulo: `${n.anfitriona} ${acepta ? 'aceptó' : 'no aceptó'} ser anfitriona`, mensaje: `${n.edicion}.`,
  }), uid);
  return resultado;
}

/** La dueña la saca (o retira el pedido), o la anfitriona se baja. */
export async function terminar({ id, uid, rol }) {
  const a = await traer(id);
  const esDuenia = await administra(a.duenia, { uid, rol });
  if (!esDuenia && !(await administra(a.anfitriona, { uid, rol }))) throw new AnfitrionaError(403, 'Sólo quien administra puede hacer esto.');
  if (a.estado === 'pendiente' && !esDuenia) throw new AnfitrionaError(409, 'Ese pedido es de la otra organización: podés rechazarlo.');
  const fin = await Anfitriona.findOneAndUpdate(
    { _id: id, estado: a.estado, vigente: true },
    { $set: { estado: a.estado === 'pendiente' ? 'cancelada' : 'terminada', vigente: false, terminadaPor: uid, terminadaEn: new Date() } },
    { new: true },
  );
  if (!fin) throw new AnfitrionaError(409, 'Eso ya había cambiado. Actualizá la página.');
  if (a.estado === 'activa') {
    avisar(a, esDuenia ? 'anfitriona' : 'duenia', 'anfitriona-terminada', (n) => ({
      titulo: `${n.anfitriona} ya no es anfitriona`, mensaje: `${n.edicion}.`,
    }), uid);
  }
  return fin;
}

// --- Lecturas ---

const FICHA = 'nombre logo';
const ficha = (o) => ({ _id: o._id, nombre: o.nombre, logo: o.logo ?? null });

/** Públicas: quién recibió cada edición, también las que ya terminaron. Map edicionId → fichas. */
export async function anfitrionasPorEdicion(ediciones) {
  const filas = await Anfitriona.find({ edicion: { $in: ediciones }, estado: 'activa' }).populate('anfitriona', FICHA).lean();
  const mapa = new Map();
  for (const f of filas.filter((x) => x.anfitriona)) mapa.set(String(f.edicion), [...(mapa.get(String(f.edicion)) ?? []), ficha(f.anfitriona)]);
  return mapa;
}

export async function publicasDeTemporada(temporadaId) {
  const { donde } = await destinoDe(temporadaId);
  const filas = await Anfitriona.find({ ...donde, estado: 'activa' }).populate('anfitriona', FICHA).lean();
  return filas.filter((f) => f.anfitriona).map((f) => ficha(f.anfitriona));
}

/** Para la dueña: a quién nombró en esta edición y a quién puede nombrar. */
export async function paraLaDuenia({ temporadaId, uid, rol }) {
  const { donde, duenia } = await destinoDe(temporadaId);
  if (!(await administra(duenia, { uid, rol }))) throw new AnfitrionaError(403, 'Sólo quien administra la organización.');
  const [edicion, filas, { organizaciones }] = await Promise.all([
    describir(donde),
    Anfitriona.find({ ...donde, vigente: true }).sort({ createdAt: 1 }).populate('anfitriona', FICHA).lean(),
    cadena(duenia),
  ]);
  const nombradas = filas.filter((f) => f.anfitriona && (f.estado === 'activa' || new Date(f.vence) > new Date()));
  const ya = new Set(nombradas.map((f) => String(f.anfitriona._id)));
  return {
    edicion,
    nombradas: nombradas.map((f) => ({ _id: f._id, estado: f.estado, organizacion: ficha(f.anfitriona) })),
    opciones: organizaciones.filter((o) => !ya.has(String(o._id))).map(({ _id, nombre }) => ({ _id, nombre })),
  };
}

/** Para la anfitriona: lo que le proponen y las ediciones que recibe. */
export async function paraLaAnfitriona({ organizacionId, uid, rol }) {
  if (!(await hasOrgPermission({ organizacionId, usuarioId: uid, rolGlobal: rol, permission: 'matches.approve' }))) return { pedidos: [], ediciones: [] };
  const [puedeResponder, filas] = await Promise.all([
    administra(organizacionId, { uid, rol }),
    Anfitriona.find({ anfitriona: organizacionId, vigente: true }).sort({ createdAt: -1 }).populate('duenia', FICHA).lean(),
  ]);
  const salida = { pedidos: [], ediciones: [] };
  for (const f of filas) {
    if (!f.duenia || (f.estado === 'pendiente' && (!puedeResponder || new Date(f.vence) <= new Date()))) continue;
    const edicion = await describir(f);
    if (edicion) salida[f.estado === 'pendiente' ? 'pedidos' : 'ediciones'].push({ _id: f._id, duenia: ficha(f.duenia), ...edicion });
  }
  salida.ediciones.sort((a, b) => Number(b.abierta) - Number(a.abierta) || +(b.fechaInicio ?? 0) - +(a.fechaInicio ?? 0));
  return salida;
}
