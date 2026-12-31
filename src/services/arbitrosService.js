// services/arbitrosService.js
//
// Las páginas de árbitros. Una organización elige entre su staff; cualquiera se puede ofrecer desde
// Manager y entra cuando la organización lo acepta.
import mongoose from 'mongoose';
import AsignacionPartido from '../models/Partido/AsignacionPartido.js';
import Partido from '../models/Partido/Partido.js';
import Competencia from '../models/Competencia/Competencia.js';
import Temporada from '../models/Competencia/Temporada.js';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import Organizacion from '../models/Organizacion.js';
import MiembroOrganizacion from '../models/Organizacion/MiembroOrganizacion.js';
import Usuario from '../models/Usuario.js';
import { CUERPO_ARBITRAL, NOMBRE_ROL_PARTIDO, ROLES_ARBITRO } from '../constants/matchPermissions.js';
import { esAdminDeOrganizacion, hasOrgPermission } from './orgPermissionService.js';
import { temporadasQueReciben } from './anfitrionaService.js';
import { estadoDeOrganizaciones } from './reconocimientoService.js';
import { arbitrajeDeJugador } from './cuerpoArbitralService.js';
import {
  CAMPOS_VISIBLES, POBLAR_VISIBLES, choquesDeEquipos, designacionesDePartidos, equiposDondeJuega, partidoVisible, pendientesDeEquipos,
} from './designacionArbitralService.js';
import { adminsDeLaOrganizacion, avisarSinBloquear, crear } from './notificacionService.js';
import { rolesDe } from '../utils/rolesDeMiembro.js';

const ROLES = Object.keys(CUERPO_ARBITRAL);
const POR_JUGAR = ['programado', 'en_juego'];
const MAX_PARTIDOS = 80;

export class ArbitrosError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// --- La persona que arbitra ---

export async function miArbitraje(uid) {
  const [asignaciones, equipos, miembros] = await Promise.all([
    AsignacionPartido.find({ usuarioId: uid, estado: 'activa', partido: { $ne: null } })
      .populate({ path: 'partido', select: CAMPOS_VISIBLES, populate: POBLAR_VISIBLES }).populate('equipo', 'nombre').lean(),
    equiposDondeJuega(uid),
    MiembroOrganizacion.find({ usuarioId: uid }).select('organizacion rol roles estado').lean(),
  ]);

  const proximos = new Map();
  for (const a of asignaciones) {
    if (!a.partido || !POR_JUGAR.includes(a.partido.estado)) continue;
    const id = String(a.partido._id);
    if (!proximos.has(id)) proximos.set(id, { partido: partidoVisible(a.partido), puestos: [] });
    proximos.get(id).puestos.push({ rol: a.rol, puesto: NOMBRE_ROL_PARTIDO[a.rol], equipo: a.equipo?.nombre ?? null });
  }

  const [delEquipo, arbitraje, organizaciones] = await Promise.all([
    pendientesDeEquipos(equipos), arbitrajeDeJugador(uid), organizacionesParaArbitrar({ uid, equipos, miembros }),
  ]);
  return {
    proximos: [...proximos.values()].sort((a, b) => b.partido.fechaConfirmada - a.partido.fechaConfirmada || new Date(a.partido.fecha) - new Date(b.partido.fecha)),
    delEquipo: delEquipo.map((d) => ({ ...d, yo: d.puestos.find((p) => p.personas.some((x) => x.usuarioId === uid))?.rol ?? null })),
    arbitraje,
    organizaciones,
  };
}

/** Las que se ven en Public, con cómo está esta persona en cada una. Primero donde juegan sus equipos. */
async function organizacionesParaArbitrar({ uid, equipos, miembros }) {
  const [todas, { ocultas }, temporadas] = await Promise.all([
    Organizacion.find({ activa: { $ne: false } }).select('nombre logo creadoPor administradores').sort({ nombre: 1 }).lean(),
    estadoDeOrganizaciones(),
    ParticipacionTemporada.find({ equipo: { $in: equipos } }).distinct('temporada'),
  ]);
  const competencias = await Temporada.find({ _id: { $in: temporadas } }).distinct('competencia');
  const cercanas = new Set((await Competencia.find({ _id: { $in: competencias } }).distinct('organizacion')).map(String));
  return todas.filter((o) => !ocultas.has(String(o._id))).map((o) => {
    const m = miembros.find((x) => String(x.organizacion) === String(o._id));
    const admin = String(o.creadoPor) === uid || (o.administradores ?? []).some((a) => String(a) === uid);
    let estado = null;
    if (m?.estado === 'postulado') estado = 'postulado';
    else if (m?.estado === 'activo' && rolesDe(m).includes('arbitro')) estado = 'arbitro';
    else if (admin || m) estado = 'otro';
    return { _id: String(o._id), nombre: o.nombre, logo: o.logo ?? null, estado, cercana: cercanas.has(String(o._id)) };
  }).sort((a, b) => !!b.estado - !!a.estado || b.cercana - a.cercana);
}

export async function postularse({ organizacionId, uid }) {
  const org = mongoose.isValidObjectId(organizacionId) ? await Organizacion.findById(organizacionId).select('nombre activa').lean() : null;
  if (!org || org.activa === false) throw new ArbitrosError(404, 'Esa organización ya no existe');
  const usuario = await Usuario.findById(uid).select('nombre emailVerificado').lean();
  if (!usuario?.emailVerificado) throw new ArbitrosError(403, 'Confirmá tu email para ofrecerte como árbitro.');
  if (await esAdminDeOrganizacion({ organizacionId, usuarioId: uid })) throw new ArbitrosError(409, 'Ya administrás esta organización: te podés asignar directamente.');
  const previo = await MiembroOrganizacion.findOne({ organizacion: organizacionId, usuarioId: uid }).lean();
  if (previo?.estado === 'postulado') return;
  if (previo) throw new ArbitrosError(409, 'Ya tenés un lugar en esta organización. Pedile a quien la administra que te sume como árbitro.');
  try {
    await MiembroOrganizacion.create({ organizacion: organizacionId, usuarioId: uid, roles: ['arbitro'], rol: 'arbitro', estado: 'postulado', creadoPor: uid });
  } catch (error) {
    if (error.code === 11000) return; // doble clic
    throw error;
  }
  avisarSinBloquear(async () => crear(await adminsDeLaOrganizacion(organizacionId), {
    tipo: 'arbitro-postulado', titulo: `${usuario.nombre || 'Alguien'} se ofrece para arbitrar`.slice(0, 160), mensaje: `Quiere sumarse a los árbitros de ${org.nombre}.`,
    link: '/arbitros', app: 'organizaciones', entidad: 'organizacion', entidadId: organizacionId,
  }));
}

export const retirarPostulacion = ({ organizacionId, uid }) =>
  MiembroOrganizacion.deleteOne({ organizacion: organizacionId, usuarioId: uid, estado: 'postulado' });

export async function responderPostulacion({ organizacionId, miembroId, acepta, uid, rol }) {
  if (!(await esAdminDeOrganizacion({ organizacionId, usuarioId: uid, rolGlobal: rol }))) {
    throw new ArbitrosError(403, 'Sólo quien administra la organización puede sumar gente');
  }
  const filtro = { _id: miembroId, organizacion: organizacionId, estado: 'postulado' };
  const m = mongoose.isValidObjectId(miembroId) && (acepta
    ? await MiembroOrganizacion.findOneAndUpdate(filtro, { $set: { estado: 'activo' } }).lean()
    : await MiembroOrganizacion.findOneAndDelete(filtro).lean());
  if (!m) throw new ArbitrosError(409, 'Ese pedido ya no está pendiente');
  avisarSinBloquear(async () => {
    const org = await Organizacion.findById(organizacionId).select('nombre').lean();
    await crear([m.usuarioId], {
      tipo: 'arbitro-resuelto',
      titulo: acepta ? `Ya sos árbitro de ${org?.nombre}`.slice(0, 160) : `${org?.nombre} no te sumó como árbitro`.slice(0, 160),
      mensaje: acepta ? 'Cuando te asignen un partido te avisamos.' : 'Podés ofrecerte en otras organizaciones.',
      link: '/arbitros', app: 'manager', entidad: 'organizacion', entidadId: organizacionId,
    });
  });
}

// --- La organización ---

/** Competencias cuyos partidos reparte esta persona. */
export async function competenciasQueReparte({ organizacionId, uid, rol }) {
  const todas = await hasOrgPermission({ organizacionId, usuarioId: uid, rolGlobal: rol, permission: 'matches.approve' });
  const ids = await Competencia.find({
    organizacion: organizacionId, ...(todas ? {} : { $or: [{ creadoPor: uid }, { administradores: uid }] }),
  }).distinct('_id');
  return { ids, recibidas: todas ? (await temporadasQueReciben([organizacionId])).map((t) => t._id) : [] };
}

export async function arbitrosDeOrganizacion({ organizacionId, uid, rol }) {
  if (!(await hasOrgPermission({ organizacionId, usuarioId: uid, rolGlobal: rol, permission: 'org.view_private' }))) {
    const { ids } = await competenciasQueReparte({ organizacionId, uid, rol });
    if (!ids.length) throw new ArbitrosError(403, 'No tenés permiso para ver los árbitros de esta organización');
  }
  const [puedeSumar, propias, reparte, miembros] = await Promise.all([
    esAdminDeOrganizacion({ organizacionId, usuarioId: uid, rolGlobal: rol }),
    Competencia.find({ organizacion: organizacionId }).distinct('_id'),
    competenciasQueReparte({ organizacionId, uid, rol }),
    MiembroOrganizacion.find({ organizacion: organizacionId, estado: { $in: ['activo', 'postulado'] } }).populate('usuarioId', 'nombre').sort({ createdAt: 1 }).lean(),
  ]);
  const conCuenta = miembros.filter((m) => m.usuarioId?._id);
  const cuerpo = conCuenta.filter((m) => m.estado === 'activo' && rolesDe(m).some((r) => ['arbitro', 'planillero'].includes(r)));

  const trabajos = await AsignacionPartido.find({
    usuarioId: { $in: cuerpo.map((m) => String(m.usuarioId._id)) }, estado: 'activa', partido: { $ne: null }, rol: { $in: ROLES },
  }).select('usuarioId partido rol').populate('partido', 'competencia estado fecha').lean();
  const deLaCasa = new Set(propias.map(String));
  const personas = cuerpo.map((m) => {
    const suyos = trabajos.filter((t) => t.usuarioId === String(m.usuarioId._id) && deLaCasa.has(String(t.partido?.competencia)));
    const cuantos = (lista) => new Set(lista.map((t) => String(t.partido._id))).size;
    const terminados = suyos.filter((t) => t.partido.estado === 'finalizado');
    return {
      miembroId: String(m._id),
      usuarioId: String(m.usuarioId._id),
      nombre: m.usuarioId.nombre || 'Sin nombre',
      roles: rolesDe(m),
      proximos: cuantos(suyos.filter((t) => POR_JUGAR.includes(t.partido.estado))),
      dirigidos: cuantos(terminados.filter((t) => ROLES_ARBITRO.includes(t.rol))),
      enMesa: cuantos(terminados.filter((t) => !ROLES_ARBITRO.includes(t.rol))),
    };
  }).sort((a, b) => a.nombre.localeCompare(b.nombre));

  return {
    puedeSumar,
    personas,
    postulaciones: puedeSumar ? conCuenta.filter((m) => m.estado === 'postulado')
      .map((m) => ({ miembroId: String(m._id), nombre: m.usuarioId.nombre || 'Sin nombre', desde: m.createdAt })) : [],
    ...await partidosPorCubrir(reparte),
  };
}

async function partidosPorCubrir({ ids, recibidas }) {
  const deEllas = { $or: [{ competencia: { $in: ids } }, { temporada: { $in: recibidas } }], estado: { $in: POR_JUGAR } };
  const [lista, sinFecha] = await Promise.all([
    Partido.find({ ...deEllas, fechaConfirmada: { $ne: false }, fecha: { $gte: new Date(Date.now() - 24 * 3600000) } })
      .select(CAMPOS_VISIBLES).populate(POBLAR_VISIBLES).sort({ fecha: 1 }).limit(MAX_PARTIDOS + 1).lean(),
    Partido.countDocuments({ ...deEllas, fechaConfirmada: false }),
  ]);
  const partidos = lista.slice(0, MAX_PARTIDOS);
  const idsPartidos = partidos.map((p) => p._id);
  const [asignadas, designaciones, choques] = await Promise.all([
    AsignacionPartido.find({ partido: { $in: idsPartidos }, estado: 'activa', rol: { $in: ROLES } }).populate('usuarioId', 'nombre').lean(),
    designacionesDePartidos(idsPartidos),
    partidos.length ? choquesDeEquipos(partidos) : [],
  ]);
  return {
    hayMas: lista.length > MAX_PARTIDOS,
    sinFecha,
    partidos: partidos.map((p) => {
      const de = (xs) => xs.filter((x) => String(x.partido) === String(p._id));
      return {
        ...partidoVisible(p),
        fase: p.fase ? String(p.fase) : null,
        personas: de(asignadas).filter((a) => a.usuarioId?._id && !a.equipo).sort((a, b) => ROLES.indexOf(a.rol) - ROLES.indexOf(b.rol))
          .map((a) => ({ rol: a.rol, puesto: NOMBRE_ROL_PARTIDO[a.rol], nombre: a.usuarioId.nombre || 'Sin nombre' })),
        equipos: de(designaciones).filter((d) => d.equipo).map((d) => ({
          nombre: d.equipo.nombre,
          pide: d.puestos.reduce((n, x) => n + x.cantidad, 0),
          anotados: de(asignadas).filter((a) => String(a.equipo) === String(d.equipo._id)).length,
          principal: d.puestos.some((x) => x.rol === 'arbitro'),
        })),
        avisos: de(choques).map((c) => c.texto),
      };
    }),
  };
}
