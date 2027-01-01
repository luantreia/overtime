// services/certamenService.js
//
// Certamen: varias competencias (categorías) que la gente conoce como una sola. Ver el modelo.
import mongoose from 'mongoose';
import Certamen from '../models/Competencia/Certamen.js';
import Edicion from '../models/Competencia/Edicion.js';
import Competencia from '../models/Competencia/Competencia.js';
import Temporada from '../models/Competencia/Temporada.js';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import '../models/Equipo/Equipo.js';
import '../models/Organizacion.js';
import { hasOrgPermission } from './orgPermissionService.js';
import Anfitriona from '../models/Competencia/Anfitriona.js';
import { anfitrionasPorEdicion } from './anfitrionaService.js';
import { edicionPara } from './edicionService.js';

export class CertamenError extends Error {
  constructor(status, mensaje) {
    super(mensaje);
    this.status = status;
  }
}

const MODALIDADES = ['Foam', 'Cloth'];
const CATEGORIAS = ['Masculino', 'Femenino', 'Mixto', 'Libre'];
const lugar = (c) => MODALIDADES.indexOf(c.modalidad) * 10 + CATEGORIAS.indexOf(c.categoria);
/** Siempre en el mismo orden: Foam y después Cloth; masculino, femenino, mixto y libre. */
export const ordenarCategorias = (lista) => [...lista].sort((a, b) => lugar(a) - lugar(b));

const dias = (valores) => valores.filter(Boolean).map((v) => +new Date(v));

/** Hay temporadas que nadie cierra: si ya hay campeón o pasó la fecha de fin, terminó. */
function estadoDeEdicion(temporadas, fin, ahora) {
  if (temporadas.every((t) => t.estado === 'finalizada' || t.ganador) || (fin && fin < ahora - 86400000)) return 'finalizada';
  return temporadas.some((t) => t.estado !== 'en_creacion') ? 'en_curso' : 'proxima';
}

/** El certamen con sus categorías y ediciones, de la más nueva a la más vieja. */
export async function detalleCertamen(id, ahora = Date.now()) {
  const certamen = await Certamen.findById(id).select('-creadoPor').populate('organizacion', 'nombre logo').lean();
  if (!certamen) throw new CertamenError(404, 'No encontramos esa competencia.');
  const categorias = ordenarCategorias(await Competencia.find({ certamen: id }).select('nombre modalidad categoria estado foto rankedEnabled').lean());
  const [ediciones, temporadas] = await Promise.all([
    Edicion.find({ certamen: id }).select('nombre').lean(),
    Temporada.find({ competencia: { $in: categorias.map((c) => c._id) }, edicion: { $ne: null } })
      .select('competencia edicion nombre estado fechaInicio fechaFin ganador').populate('ganador', 'nombre escudo').lean(),
  ]);
  const anfitrionas = await anfitrionasPorEdicion(ediciones.map((e) => e._id));
  const cuentas = await ParticipacionTemporada.aggregate([
    { $match: { temporada: { $in: temporadas.map((t) => t._id) }, estado: 'activo' } },
    { $group: { _id: '$temporada', n: { $sum: 1 } } },
  ]);
  const equipos = new Map(cuentas.map((c) => [String(c._id), c.n]));

  const lista = ediciones.flatMap((e) => {
    const suyas = temporadas.filter((t) => String(t.edicion) === String(e._id));
    if (!suyas.length) return [];
    const inicios = dias(suyas.map((t) => t.fechaInicio));
    const fines = dias(suyas.map((t) => t.fechaFin));
    const fin = fines.length ? Math.max(...fines) : null;
    return [{
      _id: e._id,
      nombre: e.nombre,
      fechaInicio: inicios.length ? new Date(Math.min(...inicios)) : null,
      fechaFin: fin ? new Date(fin) : null,
      estado: estadoDeEdicion(suyas, fin, ahora),
      anfitrionas: anfitrionas.get(String(e._id)) ?? [],
      categorias: categorias.flatMap((c) => suyas.filter((t) => String(t.competencia) === String(c._id)).map((t) => ({
        competencia: c._id, temporada: t._id, modalidad: c.modalidad, categoria: c.categoria,
        estado: t.estado, ganador: t.ganador ?? null, equipos: equipos.get(String(t._id)) ?? 0,
      }))),
    }];
  });
  lista.sort((a, b) => +(b.fechaInicio ?? 0) - +(a.fechaInicio ?? 0));
  return { ...certamen, categorias, ediciones: lista };
}

export const exigirOrganizacion = async (organizacionId, { uid, rol }) => {
  if (!(await hasOrgPermission({ organizacionId: String(organizacionId ?? ''), usuarioId: uid, rolGlobal: rol, permission: 'events.create' }))) {
    throw new CertamenError(403, 'No tenés permiso para cambiar las competencias de esta organización.');
  }
};

export const exigirCategoriaLibre = async ({ certamenId, modalidad, categoria, menos = null }, session = null) => {
  if (await Competencia.exists({ certamen: certamenId, modalidad, categoria, _id: { $ne: menos } }).session(session)) {
    throw new CertamenError(409, `Esa competencia ya tiene ${modalidad} ${categoria}.`);
  }
};

/** O todas llevan ranking de jugadores (es una LoD) o ninguna: funcionan distinto y no se mezclan. */
export const exigirMismoTipo = async ({ certamenId, rankedEnabled, menos = null }, session = null) => {
  const distinta = rankedEnabled ? { $ne: true } : true;
  if (await Competencia.exists({ certamen: certamenId, rankedEnabled: distinta, _id: { $ne: menos } }).session(session)) {
    throw new CertamenError(409, 'Una LoD no se puede juntar con categorías sin ranking de jugadores.');
  }
};

const terminarAnfitrionas = (ediciones, session) => Anfitriona.updateMany(
  { edicion: { $in: ediciones }, vigente: true },
  { $set: { estado: 'terminada', vigente: false, terminadaEn: new Date() } },
  { session },
);

/** Una edición sin temporadas no se ve en ningún lado: no se deja suelta. */
export async function borrarEdicionVacia(id, session = null) {
  if (await Temporada.exists({ edicion: id }).session(session)) return;
  await terminarAnfitrionas([id], session);
  await Edicion.deleteOne({ _id: id }, { session });
}

/** Lo mismo con un certamen sin categorías. */
export async function borrarCertamenVacio(id, session = null) {
  if (await Competencia.exists({ certamen: id }).session(session)) return;
  await terminarAnfitrionas(await Edicion.find({ certamen: id }).session(session).distinct('_id'), session);
  await Edicion.deleteMany({ certamen: id }, { session });
  await Certamen.deleteOne({ _id: id }, { session });
}

const textoDe = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export async function crearCertamen({ organizacion, nombre, tipo, creadoPor }, session = null) {
  const limpio = textoDe(nombre, 120);
  if (!limpio) throw new CertamenError(400, 'Ponele un nombre a la competencia.');
  const repetido = await Certamen.exists({ organizacion, nombre: limpio }).collation({ locale: 'es', strength: 2 }).session(session);
  if (repetido) throw new CertamenError(409, `Ya tenés una competencia que se llama "${limpio}".`);
  const [certamen] = await Certamen.create([{ organizacion, nombre: limpio, tipo, creadoPor }], { session });
  return certamen;
}

export async function editarCertamen(id, body, usuario) {
  const certamen = await Certamen.findById(id);
  if (!certamen) throw new CertamenError(404, 'No encontramos esa competencia.');
  await exigirOrganizacion(certamen.organizacion, usuario);
  if (body?.nombre !== undefined) {
    const nombre = textoDe(body.nombre, 120);
    if (!nombre) throw new CertamenError(400, 'Ponele un nombre a la competencia.');
    const repetido = await Certamen.exists({ organizacion: certamen.organizacion, nombre, _id: { $ne: id } }).collation({ locale: 'es', strength: 2 });
    if (repetido) throw new CertamenError(409, `Ya tenés una competencia que se llama "${nombre}".`);
    certamen.nombre = nombre;
  }
  if (body?.descripcion !== undefined) certamen.descripcion = textoDe(body.descripcion, 2000);
  await certamen.save();
  return certamen;
}

/** Mueve una categoría a un certamen (o la deja suelta) y ubica sus temporadas en las ediciones. */
export async function ubicarCategoria(competencia, certamenId, session = null) {
  const anterior = competencia.certamen;
  if (certamenId) {
    await exigirCategoriaLibre({ certamenId, modalidad: competencia.modalidad, categoria: competencia.categoria, menos: competencia._id }, session);
    await exigirMismoTipo({ certamenId, rankedEnabled: competencia.rankedEnabled, menos: competencia._id }, session);
  }
  await Competencia.updateOne({ _id: competencia._id }, { $set: { certamen: certamenId } }, { session });
  for (const t of await Temporada.find({ competencia: competencia._id }).select('nombre edicion').session(session).lean()) {
    const edicion = await edicionPara({ temporada: t, certamenId, session });
    await Temporada.updateOne({ _id: t._id }, { $set: { edicion } }, { session });
  }
  if (anterior && String(anterior) !== String(certamenId)) await borrarCertamenVacio(anterior, session);
}

/** `certamen`: id de uno de la misma organización, o null para dejarla suelta. `nombre`: uno nuevo. */
export async function asignarCategoria({ competenciaId, certamen, nombre, usuario }) {
  const competencia = await Competencia.findById(competenciaId).select('organizacion certamen modalidad categoria tipo rankedEnabled').lean();
  if (!competencia) throw new CertamenError(404, 'No encontramos esa categoría.');
  await exigirOrganizacion(competencia.organizacion, usuario);
  if (!nombre && certamen !== null) {
    const valido = typeof certamen === 'string' && mongoose.isObjectIdOrHexString(certamen)
      && await Certamen.exists({ _id: certamen, organizacion: competencia.organizacion });
    if (!valido) throw new CertamenError(400, 'Elegí una competencia de la misma organización.');
  }
  const session = await mongoose.startSession();
  try {
    let destino;
    await session.withTransaction(async () => {
      destino = nombre
        ? (await crearCertamen({ organizacion: competencia.organizacion, nombre, tipo: competencia.tipo, creadoPor: usuario.uid }, session))._id
        : certamen;
      await ubicarCategoria(competencia, destino, session);
    });
    return { certamen: destino };
  } finally {
    await session.endSession();
  }
}
