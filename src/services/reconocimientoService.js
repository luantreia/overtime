// services/reconocimientoService.js
//
// Alta de organizaciones sin aprobación, y quién las avala.
//
// Las que crean sus dueños entran como "nuevas" (`nueva: true`) y funcionan enseguida. Pasan a
// reconocidas cuando las afilia una reconocida, y dejan de serlo si se corta la única que las avalaba.
// Las que ya estaban, y las que crea o reconoce el Super Admin, son la base: no dependen de nadie.
// No tiene nada que ver con `verificada`, que es la marca del ranking de LoD.
//
// Mientras es nueva: lleva la etiqueta, sólo juegan en ella equipos que aceptaron (ver
// `exigirConsentimiento` en altaGuiadaService) y con 3 reportes sale de los listados.
import mongoose from 'mongoose';
import Organizacion from '../models/Organizacion.js';
import Afiliacion from '../models/Organizacion/Afiliacion.js';
import ReporteOrganizacion, { MOTIVOS_REPORTE } from '../models/Organizacion/ReporteOrganizacion.js';
import Usuario from '../models/Usuario.js';
import { esAdminDeOrganizacion } from './orgPermissionService.js';
import { adminsDeLaOrganizacion, avisarSinBloquear, crear as crearAviso } from './notificacionService.js';

export const REPORTES_PARA_OCULTAR = 3;
export const NUEVAS_POR_CUENTA = 2;

const falla = (status, message, codigo) => Object.assign(new Error(message), { status, codigo });

/** Ids (texto) de las organizaciones que todavía no avaló ninguna reconocida. */
export async function organizacionesNuevas(session = null) {
  const nuevas = new Set((await Organizacion.find({ nueva: true }).select('_id').session(session).lean()).map((o) => String(o._id)));
  if (!nuevas.size) return nuevas;
  const avales = await Afiliacion.find({ afiliada: { $in: [...nuevas] }, estado: 'activa' }).select('organizacion afiliada').session(session).lean();
  // Una borrada o inactiva no avala a nadie.
  const vigentes = new Set((await Organizacion.find({ _id: { $in: avales.map((a) => a.organizacion) }, activa: { $ne: false } })
    .select('_id').session(session).lean()).map((o) => String(o._id)));
  let cambio = true;
  while (cambio) {
    cambio = false;
    for (const a of avales) {
      const quien = String(a.organizacion);
      if (vigentes.has(quien) && !nuevas.has(quien) && nuevas.delete(String(a.afiliada))) cambio = true;
    }
  }
  return nuevas;
}

export const esNueva = async (organizacionId, session = null) => (await organizacionesNuevas(session)).has(String(organizacionId));

/** `nuevas` y, de ésas, las que salieron de los listados por los reportes. */
export async function estadoDeOrganizaciones() {
  const nuevas = await organizacionesNuevas();
  const reportes = new Map();
  if (nuevas.size) {
    const filas = await ReporteOrganizacion.aggregate([
      { $match: { organizacion: { $in: [...nuevas].map((id) => new mongoose.Types.ObjectId(id)) } } },
      { $group: { _id: '$organizacion', total: { $sum: 1 }, motivos: { $addToSet: '$motivo' } } },
    ]);
    filas.forEach((f) => reportes.set(String(f._id), { total: f.total, motivos: f.motivos }));
  }
  const ocultas = new Set([...reportes].filter(([, r]) => r.total >= REPORTES_PARA_OCULTAR).map(([id]) => id));
  return { nuevas, ocultas, reportes };
}

/** Lo que se muestra de una organización. `nueva` pasa a ser el estado actual, no cómo entró. */
export const conEstado = (org, { nuevas, ocultas }) => ({ ...org, nueva: nuevas.has(String(org._id)), oculta: ocultas.has(String(org._id)) });

const comparable = (nombre) => nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** El nombre limpio, si nadie más lo usa. No distingue mayúsculas, acentos ni signos. */
export async function nombreLibre(crudo, salvo = null) {
  const nombre = typeof crudo === 'string' ? crudo.replace(/\s+/g, ' ').trim() : '';
  const clave = comparable(nombre);
  if (clave.length < 3 || nombre.length > 80) throw falla(400, 'El nombre tiene que tener entre 3 y 80 letras.');
  const todas = await Organizacion.find({ _id: { $ne: salvo } }).select('nombre').lean();
  const existente = todas.find((o) => comparable(o.nombre) === clave);
  if (existente) {
    throw falla(409, `Ya existe "${existente.nombre}". Si es la tuya, pedile a quien la administra un link de invitación.`, 'nombre_usado');
  }
  return nombre;
}

/** Quién puede abrir una organización por su cuenta: email confirmado y no más de dos sin avalar. */
export async function exigirPuedeCrear(uid) {
  const usuario = await Usuario.findById(uid).select('emailVerificado').lean();
  if (!usuario?.emailVerificado) throw falla(403, 'Confirmá tu email para crear una organización.', 'email_sin_verificar');
  const nuevas = await organizacionesNuevas();
  if (await Organizacion.countDocuments({ _id: { $in: [...nuevas] }, creadoPor: uid }) >= NUEVAS_POR_CUENTA) {
    throw falla(409, 'Ya tenés dos organizaciones nuevas. Vas a poder crear otra cuando una reconocida acepte a alguna de ellas.', 'demasiadas');
  }
}

export async function reportar({ organizacionId, uid, motivo }) {
  if (!MOTIVOS_REPORTE.includes(motivo)) throw falla(400, 'Elegí un motivo.');
  if (!(await Organizacion.exists({ _id: organizacionId }))) throw falla(404, 'No encontramos esa organización.');
  if (!(await esNueva(organizacionId))) throw falla(409, 'Esta organización ya está reconocida.');
  const usuario = await Usuario.findById(uid).select('emailVerificado').lean();
  if (!usuario?.emailVerificado) throw falla(403, 'Confirmá tu email para reportar.', 'email_sin_verificar');
  if (await esAdminDeOrganizacion({ organizacionId: String(organizacionId), usuarioId: uid, rolGlobal: null })) {
    throw falla(400, 'No podés reportar tu propia organización.');
  }
  try {
    await ReporteOrganizacion.create({ organizacion: organizacionId, usuario: uid, motivo });
  } catch (error) {
    if (error?.code === 11000) return; // ya la había reportado
    throw error;
  }
  if (await ReporteOrganizacion.countDocuments({ organizacion: organizacionId }) !== REPORTES_PARA_OCULTAR) return;
  avisarSinBloquear(async () => crearAviso(await adminsDeLaOrganizacion(organizacionId), {
    tipo: 'organizacion-oculta',
    titulo: 'Tu organización salió de los listados',
    mensaje: 'Varias personas la reportaron. Vuelve sola cuando la acepte una organización reconocida.',
    link: '/organizacion',
    app: 'organizaciones',
    entidad: 'organizacion',
    entidadId: organizacionId,
  }));
}
