// services/afiliacionService.js
//
// Afiliaciones de equipos y organizaciones a una organización. Doble confirmación para empezar,
// corte de un solo lado, y siempre para adelante: cortar no toca la temporada en curso.
import Afiliacion from '../models/Organizacion/Afiliacion.js';
import Organizacion from '../models/Organizacion.js';
import Equipo from '../models/Equipo/Equipo.js';
import Competencia from '../models/Competencia/Competencia.js';
import Temporada from '../models/Competencia/Temporada.js';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import { esAdminDeOrganizacion } from './orgPermissionService.js';
import { hasTeamPermission } from './teamPermissionService.js';
import { organizacionesNuevas } from './reconocimientoService.js';
import { adminsDelEquipo, adminsDeLaOrganizacion, avisarSinBloquear, crear } from './notificacionService.js';

export const DIAS_PARA_RESPONDER = 30;

export class AfiliacionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const otroLado = (lado) => (lado === 'afiliado' ? 'organizacion' : 'afiliado');
const pendienteVigente = () => ({ estado: 'pendiente', vence: { $gt: new Date() } });

async function administra(a, lado, { uid, rol }) {
  if (lado === 'organizacion') return esAdminDeOrganizacion({ organizacionId: String(a.organizacion), usuarioId: uid, rolGlobal: rol });
  if (a.equipo) return hasTeamPermission({ equipoId: String(a.equipo), usuarioId: uid, rolGlobal: rol, permission: 'team.*' });
  return esAdminDeOrganizacion({ organizacionId: String(a.afiliada), usuarioId: uid, rolGlobal: rol });
}

async function nombresDe(a) {
  const [org, afiliado] = await Promise.all([
    Organizacion.findById(a.organizacion).select('nombre').lean(),
    (a.equipo ? Equipo.findById(a.equipo) : Organizacion.findById(a.afiliada)).select('nombre').lean(),
  ]);
  return { organizacion: org?.nombre ?? 'Una organización', afiliado: afiliado?.nombre ?? 'Un afiliado' };
}

/** Avisa a quienes administran un lado. `texto` recibe los nombres y devuelve título y mensaje. */
function avisarA(a, lado, tipo, texto, excluir) {
  avisarSinBloquear(async () => {
    const alEquipo = lado === 'afiliado' && !!a.equipo;
    const uids = alEquipo
      ? await adminsDelEquipo(a.equipo, 'team.*')
      : await adminsDeLaOrganizacion(lado === 'organizacion' ? a.organizacion : a.afiliada);
    const { titulo, mensaje = '' } = texto(await nombresDe(a));
    await crear(uids, {
      tipo,
      titulo: titulo.slice(0, 160),
      mensaje,
      // Los pedidos se responden desde Inicio.
      link: tipo === 'afiliacion-pedida' ? '/dashboard' : alEquipo ? '/equipo' : '/organizacion',
      app: alEquipo ? 'dt' : 'organizaciones',
      entidad: 'afiliacion',
      entidadId: a._id,
      excluir: [excluir],
    });
  });
}

/** ¿`buscada` está en algún nivel por encima de `desde`? */
async function estaPorEncima(buscada, desde) {
  const vistas = new Set([String(desde)]);
  let nivel = [desde];
  while (nivel.length) {
    const arriba = await Afiliacion.find({ afiliada: { $in: nivel }, estado: 'activa' }).select('organizacion').lean();
    nivel = arriba.map((a) => String(a.organizacion)).filter((id) => !vistas.has(id));
    if (nivel.includes(String(buscada))) return true;
    nivel.forEach((id) => vistas.add(id));
  }
  return false;
}

async function exigirSinCirculo({ organizacion, afiliada }) {
  if (!afiliada) return;
  if (String(organizacion) === String(afiliada)) throw new AfiliacionError(400, 'Una organización no se puede afiliar a sí misma.');
  if (await estaPorEncima(afiliada, organizacion)) {
    throw new AfiliacionError(409, 'No se puede: esa organización ya está afiliada a la otra, directamente o a través de una tercera.');
  }
}

async function activar(a, uid) {
  await exigirSinCirculo(a);
  const activa = await Afiliacion.findOneAndUpdate(
    { _id: a._id, ...pendienteVigente() },
    { $set: { estado: 'activa', vigente: true, respondidaPor: uid, respondidaEn: new Date() } },
    { new: true },
  );
  if (!activa) throw new AfiliacionError(409, 'Ese pedido ya no está pendiente. Actualizá la página.');
  return activa;
}

const avisarAceptada = (a, uid) => avisarA(a, a.iniciadaPor, 'afiliacion-resuelta', (n) => (a.iniciadaPor === 'afiliado'
  ? { titulo: `${n.organizacion} aceptó la afiliación`, mensaje: `${n.afiliado} ya está afiliado a ${n.organizacion}.` }
  : { titulo: `${n.afiliado} aceptó la afiliación`, mensaje: `Ya aparece entre los afiliados de ${n.organizacion}.` }), uid);

/** Un lado pide o invita. Si el otro ya lo había pedido, se toma como que acepta. */
export async function pedir({ organizacion, equipo = null, afiliada = null, lado, uid, rol }) {
  const par = { organizacion, equipo, afiliada };
  if (!(await administra(par, lado, { uid, rol }))) throw new AfiliacionError(403, 'Sólo quien administra puede pedir una afiliación.');
  const [org, afiliado] = await Promise.all([
    Organizacion.exists({ _id: organizacion }),
    equipo ? Equipo.exists({ _id: equipo }) : Organizacion.exists({ _id: afiliada }),
  ]);
  if (!org || !afiliado) throw new AfiliacionError(404, 'No lo encontramos. Buscalo de nuevo.');
  await exigirSinCirculo(par);

  const clave = `${organizacion}:${equipo ?? afiliada}`;
  // Lo vencido deja libre el lugar para pedir de nuevo.
  await Afiliacion.updateOne(
    { clave, vigente: true, estado: 'pendiente', vence: { $lte: new Date() } },
    { $set: { estado: 'vencida', vigente: false } },
  );
  const actual = await Afiliacion.findOne({ clave, vigente: true }).lean();
  if (actual?.estado === 'activa') throw new AfiliacionError(409, 'Ya están afiliados.');
  if (actual?.iniciadaPor === lado) throw new AfiliacionError(409, 'Ya hay un pedido esperando respuesta.');
  if (actual) {
    const activa = await activar(actual, uid);
    avisarAceptada(activa, uid);
    return activa;
  }

  let nueva;
  try {
    nueva = await Afiliacion.create({
      ...par, clave, iniciadaPor: lado, pedidaPor: uid, vence: new Date(Date.now() + DIAS_PARA_RESPONDER * 86400000),
    });
  } catch (error) {
    if (error?.code === 11000) throw new AfiliacionError(409, 'Ya hay un pedido entre los dos. Actualizá la página.');
    throw error;
  }
  // Quien administra los dos lados no se pide permiso a sí mismo. El rol global no cuenta como lado propio.
  if (await administra(par, otroLado(lado), { uid, rol: null })) return activar(nueva, uid);

  avisarA(nueva, otroLado(lado), 'afiliacion-pedida', (n) => (lado === 'afiliado'
    ? { titulo: `${n.afiliado} quiere afiliarse a ${n.organizacion}`, mensaje: 'Aceptalo o rechazalo desde Inicio.' }
    : { titulo: `${n.organizacion} invita a ${n.afiliado} a afiliarse`, mensaje: 'Aceptalo o rechazalo desde Inicio.' }), uid);
  return nueva;
}

async function traer(id) {
  const a = await Afiliacion.findById(id).lean();
  if (!a) throw new AfiliacionError(404, 'No encontramos esa afiliación.');
  return a;
}

export async function responder({ id, acepta, uid, rol }) {
  const a = await traer(id);
  if (!(await administra(a, otroLado(a.iniciadaPor), { uid, rol }))) throw new AfiliacionError(403, 'Responde quien administra el otro lado.');
  if (acepta) {
    const activa = await activar(a, uid);
    avisarAceptada(activa, uid);
    return activa;
  }
  const rechazada = await Afiliacion.findOneAndUpdate(
    { _id: id, ...pendienteVigente() },
    { $set: { estado: 'rechazada', vigente: false, respondidaPor: uid, respondidaEn: new Date() } },
    { new: true },
  );
  if (!rechazada) throw new AfiliacionError(409, 'Ese pedido ya no está pendiente. Actualizá la página.');
  avisarA(rechazada, a.iniciadaPor, 'afiliacion-resuelta', (n) => ({
    titulo: a.iniciadaPor === 'afiliado' ? `${n.organizacion} no aceptó la afiliación` : `${n.afiliado} no aceptó la afiliación`,
  }), uid);
  return rechazada;
}

/** Retira un pedido propio o corta una afiliación activa (cualquiera de los dos lados). */
export async function terminar({ id, lado, uid, rol }) {
  const a = await traer(id);
  if (!(await administra(a, lado, { uid, rol }))) throw new AfiliacionError(403, 'Sólo quien administra puede hacer esto.');
  if (a.estado === 'pendiente') {
    if (a.iniciadaPor !== lado) throw new AfiliacionError(409, 'Ese pedido es del otro lado: podés rechazarlo.');
    const cancelada = await Afiliacion.findOneAndUpdate(
      { _id: id, estado: 'pendiente' }, { $set: { estado: 'cancelada', vigente: false } }, { new: true });
    if (!cancelada) throw new AfiliacionError(409, 'Ese pedido ya fue respondido. Actualizá la página.');
    return cancelada;
  }
  const cortada = await Afiliacion.findOneAndUpdate(
    { _id: id, estado: 'activa' },
    { $set: { estado: 'cortada', vigente: false, cortadaPor: uid, cortadaPorLado: lado, cortadaEn: new Date() } },
    { new: true },
  );
  if (!cortada) throw new AfiliacionError(409, 'Esa afiliación ya había terminado. Actualizá la página.');
  avisarA(cortada, otroLado(lado), 'afiliacion-cortada', (n) => ({
    titulo: `Terminó la afiliación entre ${n.afiliado} y ${n.organizacion}`,
    mensaje: a.equipo
      ? 'Lo que ya está inscripto sigue igual. Para la próxima temporada va a hacer falta una invitación.'
      : 'Las ligas en curso siguen igual.',
  }), uid);
  return cortada;
}

/** Un lado elige qué se muestra de esta afiliación. No cambia lo que eligió el otro. */
export async function elegirVisibilidad({ id, lado, oculta, uid, rol }) {
  const a = await traer(id);
  if (!(await administra(a, lado, { uid, rol }))) throw new AfiliacionError(403, 'Sólo quien administra puede hacer esto.');
  const cambiada = await Afiliacion.findOneAndUpdate(
    { _id: id, estado: 'activa' },
    { $set: { [`oculta.${lado}.actividades`]: oculta.actividades, [`oculta.${lado}.sedes`]: oculta.sedes } },
    { new: true },
  );
  if (!cambiada) throw new AfiliacionError(409, 'Esa afiliación ya había terminado. Actualizá la página.');
  return cambiada;
}

/** Para inscribir: equipos con afiliación directa activa, y los que la cortaron y no la retomaron. */
export async function equiposAfiliados(organizacionId, session = null) {
  const filas = await Afiliacion.find({ organizacion: organizacionId, equipo: { $ne: null }, estado: { $in: ['activa', 'cortada'] } })
    .select('equipo estado').session(session).lean();
  const activos = new Set(filas.filter((f) => f.estado === 'activa').map((f) => String(f.equipo)));
  const cortados = new Set(filas.map((f) => String(f.equipo)).filter((e) => !activos.has(e)));
  return { activos, cortados };
}

const DATOS_ORG = 'nombre logo activa';
const DATOS_EQUIPO = 'nombre escudo';
const ficha = (d) => ({ _id: d._id, nombre: d.nombre, imagen: d.escudo ?? d.logo ?? null });
const porNombre = (a, b) => a.nombre.localeCompare(b.nombre, 'es');

/** A quién está afiliado directamente un equipo o una organización. */
export async function afiliadoA(filtro) {
  const filas = await Afiliacion.find({ ...filtro, estado: 'activa' }).populate('organizacion', DATOS_ORG).lean();
  return filas.filter((f) => f.organizacion && f.organizacion.activa !== false).map((f) => ficha(f.organizacion)).sort(porNombre);
}

/** Todo lo que cuelga de una organización. `via` dice a través de quién llega; null = directo. */
export async function cadena(organizacionId) {
  const equipos = new Map();
  const organizaciones = new Map();
  const vistas = new Set([String(organizacionId)]);
  let nivel = [{ id: String(organizacionId), nombre: null }];
  while (nivel.length) {
    const filas = await Afiliacion.find({ organizacion: { $in: nivel.map((n) => n.id) }, estado: 'activa' })
      .populate('equipo', DATOS_EQUIPO).populate('afiliada', DATOS_ORG).lean();
    const nombreDe = new Map(nivel.map((n) => [n.id, n.nombre]));
    const siguiente = [];
    for (const f of filas) {
      const via = nombreDe.get(String(f.organizacion));
      // Por niveles: si llega por dos caminos, queda el más corto.
      if (f.equipo && !equipos.has(String(f.equipo._id))) equipos.set(String(f.equipo._id), { ...ficha(f.equipo), via });
      if (f.afiliada && f.afiliada.activa !== false && !vistas.has(String(f.afiliada._id))) {
        const id = String(f.afiliada._id);
        vistas.add(id);
        organizaciones.set(id, { ...ficha(f.afiliada), via });
        siguiente.push({ id, nombre: f.afiliada.nombre });
      }
    }
    nivel = siguiente;
  }
  return { equipos: [...equipos.values()].sort(porNombre), organizaciones: [...organizaciones.values()].sort(porNombre) };
}

/**
 * A quién le conviene invitar: los equipos que juegan sus ligas y las organizaciones a las que
 * pertenecen. Salen los que ya están afiliados o tienen un pedido en curso, y las que están por encima.
 */
export async function sugerencias({ organizacion, uid, rol }) {
  if (!(await administra({ organizacion }, 'organizacion', { uid, rol }))) throw new AfiliacionError(403, 'Sólo quien administra puede invitar.');
  const ligas = await Competencia.find({ organizacion }).distinct('_id');
  const temporadas = await Temporada.find({ competencia: { $in: ligas } }).distinct('_id');
  const jugaron = await ParticipacionTemporada.find({ temporada: { $in: temporadas }, estado: 'activo' }).distinct('equipo');
  const [equipos, deEquipos, propias] = await Promise.all([
    Equipo.find({ _id: { $in: jugaron } }).select(DATOS_EQUIPO).lean(),
    Afiliacion.find({ equipo: { $in: jugaron }, organizacion: { $ne: organizacion }, estado: 'activa' }).populate('organizacion', DATOS_ORG).lean(),
    Afiliacion.find({ organizacion, vigente: true, $or: [{ estado: 'activa' }, pendienteVigente()] }).select('equipo afiliada').lean(),
  ]);
  const ya = new Set(propias.map((a) => String(a.equipo ?? a.afiliada)));
  const nombreDe = new Map(equipos.map((e) => [String(e._id), e.nombre]));
  const organizaciones = new Map();
  const pertenece = new Map();
  for (const { equipo, organizacion: o } of deEquipos) {
    if (!o || o.activa === false || !nombreDe.has(String(equipo))) continue;
    const id = String(o._id);
    if (!organizaciones.has(id)) organizaciones.set(id, { _id: o._id, nombre: o.nombre, tipo: 'organizacion', relacion: [] });
    organizaciones.get(id).relacion.push(nombreDe.get(String(equipo)));
    pertenece.set(String(equipo), [...(pertenece.get(String(equipo)) ?? []), o.nombre]);
  }
  const posibles = [];
  for (const [id, o] of organizaciones) {
    if (!ya.has(id) && !(await estaPorEncima(id, organizacion))) posibles.push({ ...o, relacion: o.relacion.sort() });
  }
  return [
    ...posibles.sort(porNombre),
    ...equipos.filter((e) => !ya.has(String(e._id)))
      .map((e) => ({ _id: e._id, nombre: e.nombre, tipo: 'equipo', relacion: (pertenece.get(String(e._id)) ?? []).sort() })).sort(porNombre),
  ];
}

const ocultaPor = (a, lado) => ({ actividades: !!a.oculta?.[lado]?.actividades, sedes: !!a.oculta?.[lado]?.sedes });

/** Lo que ve quien administra: pedidos por responder, pedidos enviados y afiliaciones activas. */
export async function paraGestionar({ organizacion = null, equipo = null, uid, rol }) {
  const permitido = equipo
    ? await administra({ equipo }, 'afiliado', { uid, rol })
    : await administra({ organizacion }, 'organizacion', { uid, rol });
  if (!permitido) throw new AfiliacionError(403, 'Sólo quien administra ve las afiliaciones.');

  const mio = String(equipo ?? organizacion);
  const filas = await Afiliacion.find({
    ...(equipo ? { equipo } : { $or: [{ organizacion }, { afiliada: organizacion }] }),
    vigente: true,
  }).sort({ createdAt: -1 }).populate('organizacion', DATOS_ORG).populate('equipo', DATOS_EQUIPO).populate('afiliada', DATOS_ORG).lean();

  const nuevas = await organizacionesNuevas();
  const salida = { recibidas: [], enviadas: [], activas: [] };
  for (const f of filas) {
    const contraparte = f.equipo ?? f.afiliada;
    if (!f.organizacion || !contraparte) continue;
    // `lado`: el que ocupa quien mira.
    const lado = String(f.organizacion._id) === mio ? 'organizacion' : 'afiliado';
    const otro = lado === 'organizacion' ? contraparte : f.organizacion;
    const item = {
      _id: f._id,
      lado,
      otro: { ...ficha(otro), tipo: lado === 'organizacion' && f.equipo ? 'equipo' : 'organizacion' },
      // Aceptarla la hace pasar de nueva a reconocida: quien responde tiene que saberlo.
      avala: lado === 'organizacion' && !!f.afiliada && nuevas.has(String(otro._id)) && !nuevas.has(mio),
      desde: f.respondidaEn ?? f.createdAt,
      vence: f.vence,
      oculta: ocultaPor(f, lado),
      ocultaElOtro: ocultaPor(f, otroLado(lado)),
      // La organización administra el equipo.
      ...(f.equipo ? { gestiona: !!f.gestion?.activa } : {}),
    };
    if (f.estado === 'activa') salida.activas.push(item);
    else if (new Date(f.vence) > new Date()) (f.iniciadaPor === lado ? salida.enviadas : salida.recibidas).push(item);
  }
  return salida;
}
