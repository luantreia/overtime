// services/canalOrganizacionService.js
//
// El canal de Overtime TV de cada organización. Se arma solo con:
//  - los videos de sus competencias;
//  - los partidos de los equipos y selecciones afiliados directamente a ella, jueguen donde jueguen;
//  - los que eligió: importados de cualquier cuenta de YouTube (`Video.canalOrg`) o ya en el catálogo (`CanalTv.videos`).
// Sale en la TV pública solo, al llegar a MINIMO_VIDEOS. El Super Admin lo puede ocultar.
//
// El `_id` del canal es el de la organización: hay uno solo por organización aunque se cree dos veces a la vez.
import CanalTv from '../models/Video/CanalTv.js';
import Video from '../models/Video/Video.js';
import Organizacion from '../models/Organizacion.js';
import Afiliacion from '../models/Organizacion/Afiliacion.js';
import Competencia from '../models/Competencia/Competencia.js';
import Partido from '../models/Partido/Partido.js';
import { estadoDeOrganizaciones } from './reconocimientoService.js';

export const MINIMO_VIDEOS = 5;

/** Qué videos programa la TV: los sueltos y la cámara principal de cada partido, si están en TV. */
export const FILTRO_TV = { enTv: true, $or: [{ partido: null }, { orden: 0 }] };
/** Canales que ve el público. */
export const CANAL_VISIBLE = { activo: true, ocultoPorAdmin: { $ne: true }, $or: [{ organizacion: null }, { habilitado: true }] };

export const emitible = (v) => v.duracion > 0 && v.duracion - (v.inicio || 0) >= 30;
/** Las cuentas de YouTube cuyos vivos salen en el canal. */
export const fuentesDeVivo = (canal) => (canal.fuentesYoutube || []).filter((f) => f.vivos !== false).map((f) => f.channelId);

const idDe = (x) => (x == null ? null : String(x._id ?? x));
/** El item de la TV al que pertenece un video: todas las partes de un partido son uno solo. */
const itemDe = (v) => idDe(v.partido) ?? String(v._id);

export const slugDe = (s) =>
  String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/**
 * Por qué un video entra al canal de una organización: 'cargado' | 'elegido' | 'competencia' |
 * 'equipo', o null si no entra. `v.partido` viene poblado con sus equipos. Puro.
 */
export function origenEnCanal(v, { organizacionId, canal, competencias, equipos }) {
  if (idDe(v.canalOrg)) return idDe(v.canalOrg) === String(organizacionId) ? 'cargado' : null;
  if ((canal?.videos || []).some((id) => idDe(id) === String(v._id))) return 'elegido';
  const competencia = idDe(v.competencia);
  if (competencia && competencias.has(competencia) && !fuera(canal?.competenciasExcluidas, competencia)) return 'competencia';
  const juega = [v.partido?.equipoLocal, v.partido?.equipoVisitante].map(idDe);
  return juega.some((e) => e && equipos.has(e) && !fuera(canal?.equiposExcluidos, e)) ? 'equipo' : null;
}
const fuera = (lista, id) => (lista || []).some((x) => idDe(x) === id);

/** El canal de la organización; si todavía no existe, lo crea. */
export async function asegurarCanal({ _id, nombre }) {
  const base = slugDe(nombre) || 'organizacion';
  // Con el id atrás no puede chocar: es el último intento.
  for (const slug of [base === 'en-vivo' ? 'en-vivo-org' : base, `${base}-org`, `${base}-${_id}`]) {
    const ya = await CanalTv.findById(_id).lean();
    if (ya) return ya;
    try {
      const ultimo = await CanalTv.findOne().sort({ orden: -1 }).select('orden').lean();
      return (await CanalTv.create({ _id, organizacion: _id, nombre, slug, orden: (ultimo?.orden ?? -1) + 1 })).toObject();
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  return CanalTv.findById(_id).lean();
}

const agrupar = (filas, clave, valor) => {
  const m = new Map();
  for (const f of filas) {
    const k = String(f[clave]);
    if (!m.has(k)) m.set(k, new Set());
    m.get(k).add(String(f[valor]));
  }
  return m;
};

/**
 * Pone al día los canales de las organizaciones con los videos que hay: crea los que llegaron al
 * mínimo y actualiza `habilitado`. `videos`: los de la TV, con el partido poblado.
 * → Map id de canal → [videos que programa]
 */
export async function sincronizarCanales(videos) {
  const [organizaciones, competencias, afiliaciones, canales, { ocultas }] = await Promise.all([
    Organizacion.find({ activa: { $ne: false } }).select('nombre').lean(),
    Competencia.find({ organizacion: { $ne: null } }).select('organizacion').lean(),
    Afiliacion.find({ estado: 'activa', equipo: { $ne: null } }).select('organizacion equipo').lean(),
    CanalTv.find({ organizacion: { $ne: null } }).lean(),
    estadoDeOrganizaciones(),
  ]);
  const competenciasDe = agrupar(competencias, 'organizacion', '_id');
  const equiposDe = agrupar(afiliaciones, 'organizacion', 'equipo');
  const canalDe = new Map(canales.map((c) => [String(c._id), c]));
  const emitibles = videos.filter(emitible);
  const programa = new Map();
  for (const org of organizaciones) {
    const id = String(org._id);
    let canal = canalDe.get(id);
    const alcance = { organizacionId: id, canal, competencias: competenciasDe.get(id) ?? new Set(), equipos: equiposDe.get(id) ?? new Set() };
    const suyos = emitibles.filter((v) => origenEnCanal(v, alcance));
    const habilitado = !ocultas.has(id) && new Set(suyos.map(itemDe)).size >= MINIMO_VIDEOS;
    if (!canal && !habilitado) continue;
    if (!canal) canal = await asegurarCanal(org);
    if (Boolean(canal.habilitado) !== habilitado) await CanalTv.updateOne({ _id: canal._id }, { $set: { habilitado } });
    programa.set(id, suyos);
    canalDe.delete(id);
  }
  // Los que quedan son de organizaciones borradas o dadas de baja.
  const sinDuenio = [...canalDe.values()].filter((c) => c.habilitado).map((c) => c._id);
  if (sinDuenio.length) await CanalTv.updateMany({ _id: { $in: sinDuenio } }, { $set: { habilitado: false } });
  return programa;
}

const POBLAR_VIDEO = [
  { path: 'partido', select: 'fecha equipoLocal equipoVisitante', populate: [{ path: 'equipoLocal', select: 'nombre' }, { path: 'equipoVisitante', select: 'nombre' }] },
  { path: 'competencia', select: 'nombre' },
];
const MAX_LISTA = 300;

/** Lo que ve quien administra el canal: estado, de dónde se arma y qué videos tiene. */
export async function paraGestionar(organizacionId, { maximo = MAX_LISTA } = {}) {
  const org = await Organizacion.findById(organizacionId).select('nombre activa').lean();
  if (!org) throw Object.assign(new Error('No encontramos esa organización'), { status: 404 });
  const canal = await asegurarCanal(org);
  const [competencias, afiliaciones, { ocultas }] = await Promise.all([
    Competencia.find({ organizacion: org._id }).select('nombre').sort({ nombre: 1 }).lean(),
    Afiliacion.find({ organizacion: org._id, estado: 'activa', equipo: { $ne: null } }).populate('equipo', 'nombre escudo tipo esSeleccionNacional').lean(),
    estadoDeOrganizaciones(),
  ]);
  const equipos = afiliaciones.map((a) => a.equipo).filter(Boolean).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const idsEquipos = equipos.map((e) => e._id);
  const partidos = idsEquipos.length
    ? await Partido.find({ $or: [{ equipoLocal: { $in: idsEquipos } }, { equipoVisitante: { $in: idsEquipos } }] }).distinct('_id')
    : [];
  const candidatos = await Video.find({
    $and: [
      { $or: FILTRO_TV.$or },
      { $or: [{ canalOrg: org._id }, { _id: { $in: canal.videos } }, { competencia: { $in: competencias.map((c) => c._id) } }, { partido: { $in: partidos } }] },
    ],
  }).select('youtubeId titulo duracion inicio enTv partido competencia canalOrg createdAt').populate(POBLAR_VIDEO).lean();

  const alcance = { organizacionId: org._id, canal, competencias: new Set(competencias.map((c) => String(c._id))), equipos: new Set(idsEquipos.map(String)) };
  const porItem = new Map();
  for (const v of candidatos) {
    const origen = origenEnCanal(v, alcance);
    if (origen && !porItem.has(itemDe(v))) porItem.set(itemDe(v), { ...v, origen });
  }
  const suyos = [...porItem.values()];
  const cantidad = suyos.filter((v) => v.enTv && emitible(v)).length;
  const cuantos = (cumple) => new Set(candidatos.filter((v) => v.enTv && emitible(v) && cumple(v)).map(itemDe)).size;
  const fechaDe = (v) => new Date(v.partido?.fecha ?? v.createdAt ?? 0).getTime();

  let estado = 'visible';
  if (canal.ocultoPorAdmin || ocultas.has(String(org._id)) || org.activa === false) estado = 'oculto';
  else if (!canal.activo) estado = 'apagado';
  else if (cantidad < MINIMO_VIDEOS) estado = 'faltanVideos';
  return {
    canal: {
      _id: canal._id, slug: canal.slug, nombre: canal.nombre, descripcion: canal.descripcion, activo: canal.activo,
      destacados: canal.destacados ?? [],
      fuentesYoutube: (canal.fuentesYoutube ?? []).map((f) => ({ channelId: f.channelId, nombre: f.nombre, vivos: f.vivos !== false })),
    },
    estado,
    minimo: MINIMO_VIDEOS,
    cantidad,
    competencias: competencias.map((c) => ({
      _id: c._id, nombre: c.nombre, incluida: !fuera(canal.competenciasExcluidas, String(c._id)), videos: cuantos((v) => idDe(v.competencia) === String(c._id)),
    })),
    equipos: equipos.map((e) => ({
      _id: e._id, nombre: e.nombre, escudo: e.escudo ?? null, seleccion: e.tipo === 'seleccion' || !!e.esSeleccionNacional,
      incluido: !fuera(canal.equiposExcluidos, String(e._id)),
      videos: cuantos((v) => [v.partido?.equipoLocal, v.partido?.equipoVisitante].some((x) => idDe(x) === String(e._id))),
    })),
    videos: suyos.sort((a, b) => fechaDe(b) - fechaDe(a)).slice(0, maximo)
      .map(({ canalOrg: _c, createdAt: _f, ...v }) => ({ ...v, listo: emitible(v) })),
    total: suyos.length,
  };
}

/**
 * Suma videos de YouTube al canal. Los que ya están en el catálogo se reusan (así traen su partido);
 * los demás se cargan como videos propios del canal. → { sumados, repetidos, nuevos: [ids] }
 */
export async function sumarVideos(canal, lista, { creadoPor, canalYoutube = null }) {
  const unicos = [...new Map(lista.map((v) => [v.youtubeId, v])).values()];
  const existentes = await Video.find({
    youtubeId: { $in: unicos.map((v) => v.youtubeId) },
    $or: [{ canalOrg: canal._id }, { canalOrg: null, partido: null }, { canalOrg: null, orden: 0 }],
  }).select('youtubeId canalOrg partido').lean();
  const elegidos = new Set((canal.videos ?? []).map(String));
  const sumar = [];
  const crear = [];
  let repetidos = 0;
  for (const v of unicos) {
    const iguales = existentes.filter((e) => e.youtubeId === v.youtubeId);
    if (iguales.some((e) => e.canalOrg || elegidos.has(String(e._id)))) repetidos++;
    else if (iguales.length) sumar.push((iguales.find((e) => e.partido) ?? iguales[0])._id);
    else crear.push(v);
  }
  if (sumar.length) await CanalTv.updateOne({ _id: canal._id }, { $addToSet: { videos: { $each: sumar } } });
  const nuevos = crear.length
    ? await Video.insertMany(crear.map((v) => ({
      youtubeId: v.youtubeId, titulo: String(v.titulo || '').slice(0, 200), inicio: v.inicio || 0,
      canalOrg: canal._id, organizacion: canal.organizacion, canalYoutube, creadoPor,
    })))
    : [];
  return { sumados: sumar.length + nuevos.length, repetidos, nuevos: nuevos.map((v) => v._id) };
}
