import express from 'express';
import mongoose from 'mongoose';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import CanalTv from '../models/Video/CanalTv.js';
import Video from '../models/Video/Video.js';
import { hasOrgPermission } from '../services/orgPermissionService.js';
import { paraGestionar, sumarVideos } from '../services/canalOrganizacionService.js';
import { resolverCanalYoutube, RX_CANAL_YOUTUBE } from '../services/vivoYoutubeService.js';
import { listarVideosCanal } from '../services/videosCanalYoutubeService.js';
import { extraerYoutubeId, extraerInicio } from '../services/duracionYoutubeService.js';
import { completarDuracionesDeVideos } from '../services/duracionesPartidoService.js';
import { eliminarVideo } from '../services/videoCatalogoService.js';

/**
 * El canal de Overtime TV de una organización, administrado por ella (permiso `videos.manage`).
 * Las reglas están en services/canalOrganizacionService.js. Las cuentas de YouTube pueden ser de
 * cualquiera: agregar una no trae nada solo, se eligen los videos y sus vivos se prenden aparte.
 */
const router = express.Router({ mergeParams: true });
const MAX_FUENTES = 20;
const falla = (status, mensaje) => Object.assign(new Error(mensaje), { status });

const conErrores = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
    console.error('[tv/organizaciones]', err);
    return res.status(500).json({ error: 'Error interno' });
  }
};

router.use(verificarToken, cargarRolDesdeBD, async (req, res, next) => {
  const organizacionId = req.params.organizacionId;
  if (!mongoose.isValidObjectId(organizacionId)) return res.status(400).json({ error: 'id inválido' });
  const puede = await hasOrgPermission({ organizacionId, usuarioId: req.user.uid, rolGlobal: req.user.rol, permission: 'videos.manage' });
  return puede ? next() : res.status(403).json({ error: 'No podés administrar el canal de esta organización' });
});

const canalDe = async (req) => {
  const canal = await CanalTv.findById(req.params.organizacionId).lean();
  if (!canal) throw falla(404, 'La organización todavía no tiene canal');
  return canal;
};
const responder = async (req, res) => res.json(await paraGestionar(req.params.organizacionId));
const fuenteDe = (canal, channelId) => {
  const f = canal.fuentesYoutube.find((x) => x.channelId === channelId);
  if (!f) throw falla(404, 'Esa cuenta de YouTube no está en el canal');
  return f;
};

/**
 * @swagger
 * /api/tv/organizaciones/{organizacionId}:
 *   get:
 *     summary: Canal de TV de la organización (si no existe, lo crea)
 *     description: |
 *       `estado`: `visible` | `faltanVideos` (menos de `minimo`) | `apagado` (por la organización) |
 *       `oculto` (por Overtime). `equipos` son los afiliados directos: sus partidos entran aunque la
 *       competencia sea de otra organización.
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 *   put:
 *     summary: "{ nombre?, descripcion?, activo?, destacados?, equiposExcluidos?, competenciasExcluidas? }"
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 */
router.get('/', conErrores(responder));

router.put('/', conErrores(async (req, res) => {
  const b = req.body || {};
  const set = {};
  if (b.nombre !== undefined) {
    set.nombre = String(b.nombre || '').trim();
    if (!set.nombre || set.nombre.length > 60) throw falla(400, 'El nombre tiene que tener entre 1 y 60 letras');
  }
  if (b.descripcion !== undefined) set.descripcion = String(b.descripcion || '').trim().slice(0, 280);
  if (b.activo !== undefined) {
    if (typeof b.activo !== 'boolean') throw falla(400, 'activo debe ser true o false');
    set.activo = b.activo;
  }
  for (const campo of ['destacados', 'equiposExcluidos', 'competenciasExcluidas']) {
    if (b[campo] === undefined) continue;
    if (!Array.isArray(b[campo]) || !b[campo].every((id) => typeof id === 'string' && mongoose.isValidObjectId(id))) throw falla(400, `${campo} debe ser una lista de ids`);
    set[campo] = [...new Set(b[campo])];
  }
  if (set.destacados?.length > 20) throw falla(400, 'Podés destacar hasta 20 videos');
  const canal = await canalDe(req);
  await CanalTv.updateOne({ _id: canal._id }, { $set: set }, { runValidators: true });
  await responder(req, res);
}));

/**
 * @swagger
 * /api/tv/organizaciones/{organizacionId}/fuentes:
 *   post:
 *     summary: "Agrega una cuenta de YouTube, de quien sea: { url }. Entra con los vivos apagados."
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 * /api/tv/organizaciones/{organizacionId}/fuentes/{channelId}:
 *   patch:
 *     summary: "{ vivos: boolean }: si sus transmisiones en vivo salen en el canal"
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 *   delete:
 *     summary: Saca la cuenta (los videos ya elegidos quedan)
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 * /api/tv/organizaciones/{organizacionId}/fuentes/{channelId}/videos:
 *   get:
 *     summary: Videos de la cuenta, marcando los que ya están en el canal
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 *   post:
 *     summary: "Suma los elegidos: { videos: [{ youtubeId, titulo }] }"
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 */
router.post('/fuentes', conErrores(async (req, res) => {
  const canal = await canalDe(req);
  if (canal.fuentesYoutube.length >= MAX_FUENTES) throw falla(400, `Podés tener hasta ${MAX_FUENTES} cuentas`);
  const { channelId, nombre } = await resolverCanalYoutube(req.body?.url);
  await CanalTv.updateOne(
    { _id: canal._id, 'fuentesYoutube.channelId': { $ne: channelId } },
    { $push: { fuentesYoutube: { channelId, nombre, vivos: false } } },
    { runValidators: true },
  );
  await responder(req, res);
}));

router.param('channelId', (req, res, next, id) => (RX_CANAL_YOUTUBE.test(id) ? next() : res.status(400).json({ error: 'Cuenta inválida' })));

router.patch('/fuentes/:channelId', conErrores(async (req, res) => {
  if (typeof req.body?.vivos !== 'boolean') throw falla(400, 'vivos debe ser true o false');
  const canal = await canalDe(req);
  fuenteDe(canal, req.params.channelId);
  await CanalTv.updateOne({ _id: canal._id, 'fuentesYoutube.channelId': req.params.channelId }, { $set: { 'fuentesYoutube.$.vivos': req.body.vivos } });
  await responder(req, res);
}));

router.delete('/fuentes/:channelId', conErrores(async (req, res) => {
  const canal = await canalDe(req);
  await CanalTv.updateOne({ _id: canal._id }, { $pull: { fuentesYoutube: { channelId: req.params.channelId } } });
  await responder(req, res);
}));

router.get('/fuentes/:channelId/videos', conErrores(async (req, res) => {
  const canal = await canalDe(req);
  fuenteDe(canal, req.params.channelId);
  const pagina = typeof req.query.pageToken === 'string' ? req.query.pageToken : null;
  const [r, { videos }] = await Promise.all([listarVideosCanal(req.params.channelId, pagina), paraGestionar(canal._id, { maximo: Infinity })]);
  const ya = new Set(videos.map((v) => v.youtubeId));
  res.json({ ...r, items: r.items.map((v) => ({ ...v, enCanal: ya.has(v.youtubeId) })) });
}));

router.post('/fuentes/:channelId/videos', conErrores(async (req, res) => {
  const lista = req.body?.videos;
  if (!Array.isArray(lista) || !lista.length) throw falla(400, 'Elegí al menos un video');
  if (lista.length > 200) throw falla(400, 'Máximo 200 videos por vez');
  if (!lista.every((v) => /^[\w-]{11}$/.test(v?.youtubeId || ''))) throw falla(400, 'youtubeId inválido');
  const canal = await canalDe(req);
  fuenteDe(canal, req.params.channelId);
  const { nuevos, ...r } = await sumarVideos(canal, lista.map((v) => ({ youtubeId: v.youtubeId, titulo: v.titulo })), { creadoPor: req.user.uid, canalYoutube: req.params.channelId });
  if (nuevos.length) completarDuracionesDeVideos(nuevos);
  res.status(201).json(r);
}));

/**
 * @swagger
 * /api/tv/organizaciones/{organizacionId}/videos:
 *   post:
 *     summary: "Suma un video por link: { url, titulo? }"
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 * /api/tv/organizaciones/{organizacionId}/videos/{videoId}:
 *   delete:
 *     summary: Saca del canal un video cargado o elegido por la organización
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 */
router.post('/videos', conErrores(async (req, res) => {
  const { url, titulo } = req.body || {};
  const youtubeId = extraerYoutubeId(url);
  if (!youtubeId) throw falla(400, 'El link no es de un video de YouTube');
  const canal = await canalDe(req);
  const { nuevos, ...r } = await sumarVideos(canal, [{ youtubeId, titulo, inicio: extraerInicio(url) || 0 }], { creadoPor: req.user.uid });
  if (nuevos.length) completarDuracionesDeVideos(nuevos);
  res.status(201).json(r);
}));

router.delete('/videos/:videoId', conErrores(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.videoId)) throw falla(400, 'id inválido');
  const canal = await canalDe(req);
  // Sólo se borra lo que cargó este canal; lo del catálogo general se deja de programar y nada más.
  const propio = await Video.findOne({ _id: req.params.videoId, canalOrg: canal._id });
  if (propio) await eliminarVideo(propio);
  await CanalTv.updateOne({ _id: canal._id }, { $pull: { videos: req.params.videoId, destacados: req.params.videoId } });
  await responder(req, res);
}));

export default router;
