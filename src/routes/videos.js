import express from 'express';
import { regexBusqueda } from '../utils/escapeRegex.js';
import mongoose from 'mongoose';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import Video from '../models/Video/Video.js';
import CanalTv from '../models/Video/CanalTv.js';
import Partido from '../models/Partido/Partido.js';
import Competencia from '../models/Competencia/Competencia.js';
import { hasCompetenciaPermission } from '../services/competenciaPermissionService.js';
import { hasOrgPermission } from '../services/orgPermissionService.js';
import { hasMatchPermission } from '../services/matchPermissionService.js';
import { extraerYoutubeId, extraerInicio } from '../services/duracionYoutubeService.js';
import { completarDuracionesDeVideos, completarDuracionesEnSegundoPlano } from '../services/duracionesPartidoService.js';
import { parsearTitulo, elegirPartido } from '../services/deteccionVideoService.js';
import { agregarCamaras, fijarParte, moverVideo, eliminarVideo, hacerPrincipal, proyectarEnPartido } from '../services/videoCatalogoService.js';

/**
 * Catálogo de videos (models/Video/Video.js).
 *
 * - Super Admin: todo el catálogo (lo usa la página de TV de Overtime-Admin).
 * - Organizaciones: los videos de una competencia, con el permiso `videos.manage` sobre ella
 *   (y `match.video` sobre un partido suelto). Sin aprobación: lo que cargan sale directo.
 *
 * Cargar o mover un video de un partido rearma `Partido.videos` / `videoUrl` (proyección).
 */
const router = express.Router();
const esId = (v) => mongoose.Types.ObjectId.isValid(v);
const esAdmin = (req) => String(req.user?.rol || '').toLowerCase() === 'admin';

const conErrores = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
    if (err.code === 11000) return res.status(409).json({ error: 'Ese partido ya tiene este video' });
    console.error('[videos]', err);
    return res.status(500).json({ error: 'Error interno' });
  }
};

/** ¿Puede tocar videos de esta competencia / este partido? */
async function puedeEditar(req, { competencia, partido, canalOrg }) {
  if (esAdmin(req)) return true;
  const usuarioId = req.user?.uid;
  if (competencia) return hasCompetenciaPermission({ competenciaId: String(competencia), usuarioId, rolGlobal: req.user?.rol, permission: 'videos.manage' });
  if (partido) return hasMatchPermission({ partidoId: String(partido), usuarioId, rolGlobal: req.user?.rol, permission: 'match.video' });
  if (canalOrg) return hasOrgPermission({ organizacionId: String(canalOrg), usuarioId, rolGlobal: req.user?.rol, permission: 'videos.manage' });
  return false; // Un video suelto sin competencia ni canal es sólo del Super Admin.
}

const POBLAR = [
  { path: 'partido', select: 'fecha equipoLocal equipoVisitante marcadorLocal marcadorVisitante fase nombrePartido', populate: [{ path: 'equipoLocal', select: 'nombre escudo' }, { path: 'equipoVisitante', select: 'nombre escudo' }, { path: 'fase', select: 'nombre' }] },
  { path: 'competencia', select: 'nombre' },
  { path: 'organizacion', select: 'nombre' },
];

/**
 * @swagger
 * /api/videos/sugerencias:
 *   get:
 *     summary: Sugerencias de partido para los videos sueltos, detectadas del título. Sólo Super Admin.
 *     description: |
 *       No vincula nada: cada sugerencia la confirma una persona (PATCH /api/videos/{id}).
 *       Filtro opcional `canalYoutube` (UC…). → `[{ video, parse, estado, partidos, competencias }]`,
 *       estado `partido` | `ambiguo` | `sinPartido` | `sinDatos`. `otraModalidad: true` = el cruce no
 *       estaba en la modalidad/categoría del título y se encontró en otra del mismo año.
 *     tags: [Videos]
 *     security: [{ bearerAuth: [] }]
 */
router.get('/sugerencias', verificarToken, cargarRolDesdeBD, conErrores(async (req, res) => {
  if (!esAdmin(req)) return res.status(403).json({ error: 'Sólo Super Admin' });
  const filtro = { partido: null };
  if (typeof req.query.canalYoutube === 'string' && req.query.canalYoutube) filtro.canalYoutube = req.query.canalYoutube;
  const videos = await Video.find(filtro).select('youtubeId titulo competencia canalYoutube').sort({ titulo: 1 }).lean();

  const parseados = videos.map((v) => ({ v, parse: parsearTitulo(v.titulo) }));
  const grupos = new Map(); // "Foam|Mixto|2024" → partidos candidatos
  // Si al título le falta material o categoría ("Mixed Women"), se busca el cruce en todas las
  // que falten: los equipos suelen alcanzar para encontrarlo.
  const clave = (parse) => `${parse.material || ''}|${parse.categoria || ''}|${parse.anio || ''}`;
  // Y por si el título tiene mal la modalidad ("Foam Men" que era Cloth Men): el año entero.
  const delAnio = (parse) => `||${parse.anio || ''}`;
  for (const { parse } of parseados) {
    if (!parse.equipos) continue;
    grupos.set(clave(parse), null);
    grupos.set(delAnio(parse), null);
  }
  for (const k of grupos.keys()) {
    const [modalidad, categoria, anio] = k.split('|');
    const q = {};
    if (modalidad) q.modalidad = modalidad;
    if (categoria) q.categoria = categoria;
    if (anio) q.fecha = { $gte: new Date(`${anio}-01-01`), $lt: new Date(`${Number(anio) + 1}-01-01`) };
    grupos.set(k, await Partido.find(q)
      .select('fecha etapa grupo fase competencia equipoLocal equipoVisitante marcadorLocal marcadorVisitante')
      .populate([{ path: 'equipoLocal', select: 'nombre' }, { path: 'equipoVisitante', select: 'nombre' }, { path: 'fase', select: 'nombre' }, { path: 'competencia', select: 'nombre' }])
      .lean());
  }
  const todos = [...grupos.values()].flat();
  // Los videos que ya tiene cada partido: para ver si el que "ya tiene video" es otra parte, otra
  // cámara o un video que se coló ahí y dejó a su partido sin video.
  const videosDe = new Map();
  for (const v of await Video.find({ partido: { $in: todos.map((p) => p._id) } }).select('partido youtubeId titulo etiqueta orden').sort({ orden: 1 }).lean()) {
    const k = String(v.partido);
    if (!videosDe.has(k)) videosDe.set(k, []);
    videosDe.get(k).push({ _id: v._id, youtubeId: v.youtubeId, titulo: v.titulo, etiqueta: v.etiqueta, orden: v.orden });
  }
  const conVideo = new Set(videosDe.keys());

  const resumen = (p) => ({
    _id: p._id, fecha: p.fecha, etapa: p.etapa, grupo: p.grupo, fase: p.fase, competencia: p.competencia,
    equipoLocal: p.equipoLocal, equipoVisitante: p.equipoVisitante,
    marcadorLocal: p.marcadorLocal, marcadorVisitante: p.marcadorVisitante, tieneVideo: conVideo.has(String(p._id)), videos: videosDe.get(String(p._id)) || [],
  });
  const salida = parseados.map(({ v, parse }) => {
    const video = { _id: v._id, youtubeId: v.youtubeId, titulo: v.titulo, competencia: v.competencia };
    if (!parse.equipos) return { video, parse, estado: 'sinDatos', partidos: [], competencias: [] };
    const cand = grupos.get(clave(parse)) || [];
    let { estado, partidos } = elegirPartido(parse, cand, { conVideo });
    let otraModalidad = false;
    if (!partidos.length && clave(parse) !== delAnio(parse)) {
      // El cruce existe en otra modalidad/categoría: se sugiere, pero siempre para confirmar.
      const r = elegirPartido(parse, grupos.get(delAnio(parse)) || [], { conVideo });
      if (r.partidos.length) {
        ({ estado, partidos } = r);
        otraModalidad = true;
      }
    }
    // Sin material/categoría y sin cruce, no hay de dónde sacar la competencia: no se entiende.
    if (!partidos.length && (!parse.material || !parse.categoria)) return { video, parse, estado: 'sinDatos', partidos: [], competencias: [] };
    const comps = new Map();
    for (const p of (partidos.length ? partidos : cand)) if (p.competencia) comps.set(String(p.competencia._id), p.competencia);
    return { video, parse, estado, otraModalidad, partidos: partidos.slice(0, 5).map(resumen), competencias: [...comps.values()] };
  });
  // Dos videos que apuntan al mismo partido: partes, re-subidas o un título mal puesto. Se avisa.
  const usos = new Map();
  for (const s of salida) if (s.estado === 'partido') usos.set(String(s.partidos[0]._id), (usos.get(String(s.partidos[0]._id)) || 0) + 1);
  for (const s of salida) s.compartido = s.estado === 'partido' && usos.get(String(s.partidos[0]._id)) > 1;
  res.json(salida);
}));

/**
 * @swagger
 * /api/videos:
 *   get:
 *     summary: Lista el catálogo de videos
 *     description: |
 *       Super Admin ve todo. Los demás tienen que pasar `competencia` y tener `match.resultado`.
 *       Filtros: `competencia`, `partido`, `sinPartido=true`, `enTv=true|false`, `q` (título o youtubeId), `limite` (máx. 500).
 *     tags: [Videos]
 *     security: [{ bearerAuth: [] }]
 */
router.get('/', verificarToken, cargarRolDesdeBD, conErrores(async (req, res) => {
  const { competencia, partido, sinPartido, enTv, q } = req.query;
  if (competencia && !esId(competencia)) return res.status(400).json({ error: 'competencia inválida' });
  if (partido && !esId(partido)) return res.status(400).json({ error: 'partido inválido' });
  if (!esAdmin(req)) {
    if (!competencia) return res.status(400).json({ error: 'Indicá la competencia' });
    if (!(await puedeEditar(req, { competencia }))) return res.status(403).json({ error: 'No tenés permisos sobre esta competencia' });
  }
  const filtro = {};
  if (competencia) filtro.competencia = competencia;
  if (partido) filtro.partido = partido;
  if (sinPartido === 'true') filtro.partido = null;
  if (enTv === 'true' || enTv === 'false') filtro.enTv = enTv === 'true';
  if (q && String(q).trim()) {
    const rx = regexBusqueda(q);
    filtro.$or = [{ titulo: rx }, { youtubeId: rx }, { etiqueta: rx }];
  }
  const limite = Math.min(Number(req.query.limite) || 200, 500);
  const items = await Video.find(filtro).sort({ createdAt: -1 }).limit(limite).populate(POBLAR).lean();
  res.json(items);
}));

/**
 * @swagger
 * /api/videos:
 *   post:
 *     summary: Carga un video al catálogo
 *     description: |
 *       Body: `{ url, titulo?, etiqueta?, competencia?, partido?, enTv? }`. Con `partido`, entra
 *       como su última cámara (o la principal si no tenía) y hereda la competencia del partido.
 *       Sin `partido` es un video suelto (highlights, clínicas): requiere `competencia`, salvo para Super Admin.
 *     tags: [Videos]
 *     security: [{ bearerAuth: [] }]
 */
router.post('/', verificarToken, cargarRolDesdeBD, conErrores(async (req, res) => {
  const { url, titulo = '', etiqueta = '', enTv = true } = req.body || {};
  let { competencia = null, partido = null } = req.body || {};
  const youtubeId = extraerYoutubeId(url);
  if (!youtubeId) return res.status(400).json({ error: 'El link no es de un video de YouTube' });
  if (partido && !esId(partido)) return res.status(400).json({ error: 'partido inválido' });
  if (competencia && !esId(competencia)) return res.status(400).json({ error: 'competencia inválida' });

  if (partido) {
    const p = await Partido.findById(partido).select('competencia').lean();
    if (!p) return res.status(404).json({ error: 'Partido no encontrado' });
    competencia = p.competencia ?? null;
  }
  if (!(await puedeEditar(req, { competencia, partido }))) return res.status(403).json({ error: 'No podés cargar videos acá' });

  const inicio = extraerInicio(url) || 0;
  let video;
  if (partido) {
    await agregarCamaras(partido, [{ youtubeId, etiqueta: etiqueta || 'Cámara', tramos: [] }], { creadoPor: req.user.uid });
    video = await Video.findOne({ partido, youtubeId });
    video.set({ titulo, enTv: Boolean(enTv) });
    if (inicio) video.inicio = inicio;
    await video.save();
    if (inicio) await proyectarEnPartido(partido);
    completarDuracionesEnSegundoPlano(partido);
  } else {
    const comp = competencia ? await Competencia.findById(competencia).select('organizacion').lean() : null;
    if (competencia && !comp) return res.status(404).json({ error: 'Competencia no encontrada' });
    video = await Video.create({
      youtubeId, inicio, titulo, etiqueta, enTv: Boolean(enTv),
      competencia, organizacion: comp?.organizacion ?? null, creadoPor: req.user.uid,
    });
    completarDuracionesDeVideos([video._id]);
  }
  res.status(201).json(await Video.findById(video._id).populate(POBLAR).lean());
}));

/**
 * @swagger
 * /api/videos/{id}:
 *   patch:
 *     summary: Edita un video del catálogo
 *     description: |
 *       Body (todo opcional): `{ titulo, etiqueta, enTv, partido, principal, competencia }`.
 *       `competencia` (sólo Super Admin, sólo videos sueltos) lo asigna a una competencia sin partido.
 *       `parte` (1, 2… o null): parte de una grabación cortada; las partes de un partido se encadenan.
 *       `partido: null` lo deja suelto; otro id lo mueve a ese partido (tiene que ser de una competencia que puedas editar).
 *       `principal: true` lo hace cámara principal de su partido.
 *     tags: [Videos]
 *     security: [{ bearerAuth: [] }]
 */
router.patch('/:id', verificarToken, cargarRolDesdeBD, conErrores(async (req, res) => {
  if (!esId(req.params.id)) return res.status(400).json({ error: 'id inválido' });
  const video = await Video.findById(req.params.id);
  if (!video) return res.status(404).json({ error: 'Video no encontrado' });
  if (!(await puedeEditar(req, video))) {
    return res.status(403).json({ error: 'No podés editar este video' });
  }
  const b = req.body || {};
  const cambiaParte = Object.prototype.hasOwnProperty.call(b, 'parte');
  if (cambiaParte && b.parte !== null && !(Number.isInteger(b.parte) && b.parte >= 1 && b.parte <= 20)) {
    return res.status(400).json({ error: 'parte inválida' });
  }
  const mueve = Object.prototype.hasOwnProperty.call(b, 'partido') && String(b.partido || null) !== String(video.partido || null);
  // Antes de moverlo: al entrar a un partido, una parte se suma a la cámara en partes.
  if (cambiaParte) video.parte = b.parte;
  if (typeof b.titulo === 'string') video.titulo = b.titulo;
  if (typeof b.etiqueta === 'string') video.etiqueta = b.etiqueta;
  if (typeof b.enTv === 'boolean') video.enTv = b.enTv;
  if (Object.prototype.hasOwnProperty.call(b, 'competencia') && !video.partido && !b.partido && esAdmin(req)) {
    if (b.competencia && !esId(b.competencia)) return res.status(400).json({ error: 'competencia inválida' });
    const c = b.competencia ? await Competencia.findById(b.competencia).select('organizacion').lean() : null;
    if (b.competencia && !c) return res.status(404).json({ error: 'Competencia no encontrada' });
    video.competencia = c ? c._id : null;
    video.organizacion = c?.organizacion ?? null;
  }
  await video.save();
  if (typeof b.etiqueta === 'string' && video.partido) await proyectarEnPartido(video.partido);

  if (Object.prototype.hasOwnProperty.call(b, 'partido')) {
    const destino = b.partido || null;
    if (destino && !esId(destino)) return res.status(400).json({ error: 'partido inválido' });
    if (destino) {
      const p = await Partido.findById(destino).select('competencia').lean();
      if (!p) return res.status(404).json({ error: 'Partido no encontrado' });
      if (!(await puedeEditar(req, { competencia: p.competencia, partido: destino }))) {
        return res.status(403).json({ error: 'No podés mover el video a ese partido' });
      }
    }
    await moverVideo(video, destino);
    if (destino) completarDuracionesEnSegundoPlano(destino);
  }
  if (cambiaParte && !mueve && video.partido) {
    await fijarParte(video, video.parte);
  }
  if (b.principal === true) await hacerPrincipal(video);
  res.json(await Video.findById(video._id).populate(POBLAR).lean());
}));

/**
 * @swagger
 * /api/videos/{id}:
 *   delete:
 *     summary: Saca un video del catálogo (y de su partido)
 *     tags: [Videos]
 *     security: [{ bearerAuth: [] }]
 */
router.delete('/:id', verificarToken, cargarRolDesdeBD, conErrores(async (req, res) => {
  if (!esId(req.params.id)) return res.status(400).json({ error: 'id inválido' });
  const video = await Video.findById(req.params.id);
  if (!video) return res.status(404).json({ error: 'Video no encontrado' });
  if (!(await puedeEditar(req, video))) {
    return res.status(403).json({ error: 'No podés borrar este video' });
  }
  await eliminarVideo(video);
  // Los canales que lo tenían elegido a mano lo pierden.
  await CanalTv.updateMany({ $or: [{ videos: video._id }, { destacados: video._id }] }, { $pull: { videos: video._id, destacados: video._id } });
  res.status(204).end();
}));

export default router;
