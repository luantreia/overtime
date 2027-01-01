import express from 'express';
import mongoose from 'mongoose';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import Video from '../models/Video/Video.js';
import CanalTv from '../models/Video/CanalTv.js';
import CanalYoutube from '../models/Video/CanalYoutube.js';
import { obtenerDuraciones } from '../services/duracionYoutubeService.js';
import { proyectarEnPartido } from '../services/videoCatalogoService.js';
import { CANAL_VISIBLE, FILTRO_TV, emitible, fuentesDeVivo, sincronizarCanales, slugDe } from '../services/canalOrganizacionService.js';
import { vivosDeCanales, resolverCanalYoutube, RX_CANAL_YOUTUBE } from '../services/vivoYoutubeService.js';

const router = express.Router();
const esId = (v) => mongoose.Types.ObjectId.isValid(v);

/** Canal fijo que junta todos los vivos al aire. No es un CanalTv: lo arma esta ruta. */
const SLUG_EN_VIVO = 'en-vivo';

/**
 * Lo que está al aire ahora: canales activos, cuentas vigiladas (`CanalYoutube.vivosEnTv`) y
 * channelId → vivos[] de todas las cuentas que hay que mirar.
 */
export async function vivosAhora() {
  const [canales, vigiladas] = await Promise.all([
    CanalTv.find(CANAL_VISIBLE).sort({ orden: 1, nombre: 1 }).lean(),
    CanalYoutube.find({ vivosEnTv: true }).select('channelId').lean(),
  ]);
  const vigilados = vigiladas.map((c) => c.channelId);
  const porYoutube = await vivosDeCanales([...vigilados, ...canales.flatMap(fuentesDeVivo)]);
  return { canales, vigilados, porYoutube };
}

/**
 * @swagger
 * /api/tv/videos:
 *   get:
 *     summary: Catálogo y canales de Overtime TV
 *     description: |
 *       Sale del catálogo de videos (models/Video/Video.js): los videos sueltos y la cámara
 *       principal de cada partido, con `enTv`, y la duración efectiva de cada uno (desde el `t=`
 *       hasta el final). `_id` es el del partido (para links ya compartidos) o el del video si es
 *       suelto. `canales` son los canales activos (orden de Admin) con los `_id` que programa cada
 *       uno; si está vacío, la TV arma un canal por competencia. `ahora` es la hora del servidor.
 *     tags: [TV]
 *     responses:
 *       200:
 *         description: "{ ahora: number, items: [...], canales: [...] }"
 */
router.get('/videos', async (_req, res) => {
  try {
    const videos = await Video.find(FILTRO_TV)
      .select('youtubeId inicio duracion titulo partido competencia canalYoutube canalOrg parte')
      .populate({
        path: 'partido',
        select: 'fecha modalidad categoria marcadorLocal marcadorVisitante equipoLocal equipoVisitante fase',
        populate: [{ path: 'equipoLocal', select: 'nombre escudo' }, { path: 'equipoVisitante', select: 'nombre escudo' }, { path: 'fase', select: 'nombre' }],
      })
      .populate('competencia', 'nombre')
      .lean();

    // A YouTube sólo se le pregunta por lo que falte: desde Render suele bloquear esa consulta.
    const faltan = [...new Set(videos.filter((v) => !(v.duracion > 0)).map((v) => v.youtubeId))];
    if (faltan.length) {
      const nuevas = await obtenerDuraciones(faltan);
      const conDuracion = [...nuevas].filter(([, d]) => d > 0);
      for (const v of videos) if (nuevas.get(v.youtubeId) > 0) v.duracion = nuevas.get(v.youtubeId);
      // Lo que YouTube sí devolvió queda guardado: la próxima vez no se pregunta.
      if (conDuracion.length) {
        (async () => {
          for (const [youtubeId, duracion] of conDuracion) await Video.updateMany({ youtubeId, duracion: null }, { $set: { duracion } });
          const partidos = new Set(videos.filter((v) => v.partido && nuevas.get(v.youtubeId) > 0).map((v) => String(v.partido._id)));
          for (const id of partidos) await proyectarEnPartido(id);
        })().catch((e) => console.error('[tv] no se pudieron guardar duraciones', e.message));
      }
    }

    // Cámara principal en partes: un solo item que las encadena (`partes`, en orden).
    const partesDe = new Map(); // _id de partido → partes emitibles, ordenadas
    for (const v of videos) {
      if (!v.partido || v.parte == null || !emitible(v)) continue;
      const k = String(v.partido._id);
      if (!partesDe.has(k)) partesDe.set(k, []);
      partesDe.get(k).push(v);
    }
    for (const ps of partesDe.values()) ps.sort((a, b) => a.parte - b.parte);

    const idDeVideo = new Map(); // _id de Video → _id del item
    const todos = videos
      .map((v) => {
        if (!emitible(v)) return null;
        const p = v.partido;
        const _id = p ? String(p._id) : String(v._id);
        const partes = p && v.parte != null ? partesDe.get(_id) : null;
        idDeVideo.set(String(v._id), _id);
        if (partes && partes[0] !== v) return null; // la arrastra la primera parte
        const tramos = (partes || [v]).map((x) => ({ videoId: x.youtubeId, inicio: x.inicio || 0, duracion: x.duracion - (x.inicio || 0) }));
        return {
          _id,
          partidoId: p ? String(p._id) : null,
          videoId: v.youtubeId,
          titulo: v.titulo || '',
          inicio: tramos[0].inicio,
          duracion: tramos.reduce((t, x) => t + x.duracion, 0),
          ...(tramos.length > 1 ? { partes: tramos } : {}),
          fecha: p?.fecha,
          modalidad: p?.modalidad,
          categoria: p?.categoria,
          marcadorLocal: p?.marcadorLocal,
          marcadorVisitante: p?.marcadorVisitante,
          equipoLocal: p?.equipoLocal,
          equipoVisitante: p?.equipoVisitante,
          competencia: v.competencia,
          fase: p?.fase,
        };
      })
      .filter(Boolean)
      // Orden estable: el cliente mezcla con una semilla, así que la entrada tiene que ser la misma para todos.
      .sort((a, b) => a._id.localeCompare(b._id));

    // Los canales de las organizaciones se arman con estos mismos videos.
    const deOrganizacion = await sincronizarCanales(videos);
    const visibles = await CanalTv.find(CANAL_VISIBLE).sort({ orden: 1, nombre: 1 }).lean();
    // Un video que trajo una organización sale sólo si su canal está visible, y una sola vez aunque
    // lo hayan traído varias o ya esté en el catálogo.
    const canalVisible = new Set(visibles.map((c) => String(c._id)));
    const itemDeYoutube = new Map(videos.filter((v) => !v.canalOrg && idDeVideo.has(String(v._id))).map((v) => [v.youtubeId, idDeVideo.get(String(v._id))]));
    const descartados = new Set();
    for (const v of videos) {
      const id = String(v._id);
      if (!v.canalOrg || !idDeVideo.has(id)) continue;
      const visible = canalVisible.has(String(v.canalOrg));
      if (visible && !itemDeYoutube.has(v.youtubeId)) {
        itemDeYoutube.set(v.youtubeId, id);
        continue;
      }
      descartados.add(id);
      if (visible) idDeVideo.set(id, itemDeYoutube.get(v.youtubeId));
      else idDeVideo.delete(id);
    }
    const items = todos.filter((it) => !descartados.has(it._id));

    const porCompetencia = new Map();
    for (const v of videos) {
      const it = idDeVideo.get(String(v._id));
      if (!it || !v.competencia) continue;
      const k = String(v.competencia._id);
      if (!porCompetencia.has(k)) porCompetencia.set(k, []);
      porCompetencia.get(k).push(it);
    }
    const porCanalYoutube = new Map();
    for (const v of videos) {
      const it = idDeVideo.get(String(v._id));
      if (!it || !v.canalYoutube || v.canalOrg) continue;
      if (!porCanalYoutube.has(v.canalYoutube)) porCanalYoutube.set(v.canalYoutube, []);
      porCanalYoutube.get(v.canalYoutube).push(it);
    }
    const itemsDe = (ids) => (ids || []).map((id) => idDeVideo.get(String(id))).filter(Boolean);
    const canales = visibles
      .map((c) => {
        const ids = new Set(c.organizacion ? itemsDe((deOrganizacion.get(String(c._id)) || []).map((v) => v._id)) : [
          ...itemsDe(c.videos),
          ...(c.competencias || []).flatMap((id) => porCompetencia.get(String(id)) || []),
          ...(c.fuentesYoutube || []).flatMap((f) => porCanalYoutube.get(f.channelId) || []),
        ]);
        const conVivo = fuentesDeVivo(c).length > 0 || (c.vivosAsignados || []).length > 0;
        return { _id: String(c._id), slug: c.slug, nombre: c.nombre, descripcion: c.descripcion, ids: [...ids].sort(), destacados: itemsDe(c.destacados).filter((id) => ids.has(id)), conVivo };
      })
      // Un canal sin grabados igual se lista si puede tener vivos.
      .filter((c) => c.ids.length > 0 || c.conVivo);
    // Canal fijo "En vivo", primero: sólo vivos, de las cuentas vigiladas y de las fuentes.
    if (await CanalYoutube.exists({ vivosEnTv: true })) {
      canales.unshift({ _id: SLUG_EN_VIVO, slug: SLUG_EN_VIVO, nombre: 'En vivo', descripcion: 'Lo que se está transmitiendo ahora', ids: [], conVivo: true, soloVivo: true });
    }

    res.set('Cache-Control', 'public, max-age=300');
    res.json({ ahora: Date.now(), items, canales });
  } catch (err) {
    console.error('[tv] error armando catálogo:', err);
    res.status(500).json({ message: 'Error al armar la programación' });
  }
});

/**
 * @swagger
 * /api/tv/vivo:
 *   get:
 *     summary: Transmisiones en vivo de YouTube que están al aire ahora
 *     description: |
 *       Por cada canal activo, las transmisiones en curso de sus `fuentesYoutube` más las que se le
 *       asignaron una por una (`vivosAsignados`). `vivos` junta todas sin repetir (incluidas las de
 *       cuentas con `vivosEnTv`), para "Todos los canales"; si hay cuentas vigiladas, el primer canal
 *       es el fijo `en-vivo` con esa misma lista.
 *       YouTube se consulta como mucho cada 3 minutos por canal, no por visita.
 *     tags: [TV]
 *     responses:
 *       200:
 *         description: "{ ahora, canales: [{ slug, nombre, vivos }], vivos }"
 */
router.get('/vivo', async (_req, res) => {
  try {
    const { canales, vigilados, porYoutube } = await vivosAhora();
    const vivosDe = (ids) => ids.flatMap((id) => porYoutube.get(id) || []);
    // Todo lo que está al aire, sin repetir: las cuentas vigiladas y las fuentes de cada canal.
    const vistos = new Set();
    const vivos = vivosDe([...vigilados, ...canales.flatMap(fuentesDeVivo)])
      .filter((v) => !vistos.has(v.videoId) && vistos.add(v.videoId));
    const salida = canales
      .map((c) => {
        const asignados = new Set(c.vivosAsignados || []);
        const propios = vivosDe(fuentesDeVivo(c));
        const ya = new Set(propios.map((v) => v.videoId));
        return { slug: c.slug, nombre: c.nombre, vivos: [...propios, ...vivos.filter((v) => asignados.has(v.videoId) && !ya.has(v.videoId))] };
      });
    // El canal fijo "En vivo" junta todo lo que está al aire, asignado o no.
    if (vigilados.length) salida.unshift({ slug: SLUG_EN_VIVO, nombre: 'En vivo', vivos });
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ ahora: Date.now(), canales: salida, vivos });
  } catch (err) {
    console.error('[tv/vivo]', err);
    res.status(500).json({ message: 'Error consultando transmisiones en vivo' });
  }
});

/* ── Canales: sólo Super Admin (el de cada organización lo maneja ella: routes/tvOrganizacion.js) ─────────────────────────────────────────────── */

const soloAdmin = (req, res, next) =>
  String(req.user?.rol || '').toLowerCase() === 'admin' ? next() : res.status(403).json({ error: 'Sólo Super Admin' });

/** Campos editables de un canal, validados. → { datos } | { error } */
function leerCanal(body = {}, parcial = false) {
  const datos = {};
  if (body.nombre !== undefined || !parcial) {
    const nombre = String(body.nombre || '').trim();
    if (!nombre) return { error: 'El canal necesita un nombre' };
    datos.nombre = nombre;
  }
  if (body.slug !== undefined || !parcial) {
    const slug = slugDe(body.slug || body.nombre);
    if (!slug) return { error: 'Slug inválido' };
    if (slug === SLUG_EN_VIVO) return { error: 'El slug "en-vivo" está reservado para el canal fijo En vivo' };
    datos.slug = slug;
  }
  if (body.descripcion !== undefined) datos.descripcion = String(body.descripcion || '');
  if (body.activo !== undefined) datos.activo = Boolean(body.activo);
  if (body.ocultoPorAdmin !== undefined) datos.ocultoPorAdmin = Boolean(body.ocultoPorAdmin);
  if (body.orden !== undefined) datos.orden = Number(body.orden) || 0;
  if (body.fuentesYoutube !== undefined) {
    const ok = Array.isArray(body.fuentesYoutube) && body.fuentesYoutube.every((f) => RX_CANAL_YOUTUBE.test(f?.channelId || ''));
    if (!ok) return { error: 'fuentesYoutube debe ser una lista de { channelId, nombre }' };
    const vistos = new Set();
    datos.fuentesYoutube = body.fuentesYoutube
      .filter((f) => !vistos.has(f.channelId) && vistos.add(f.channelId))
      .map((f) => ({ channelId: f.channelId, nombre: String(f.nombre || '') }));
  }
  for (const campo of ['videos', 'competencias']) {
    if (body[campo] === undefined) continue;
    if (!Array.isArray(body[campo]) || !body[campo].every(esId)) return { error: `${campo} debe ser una lista de ids` };
    datos[campo] = [...new Set(body[campo].map(String))];
  }
  return { datos };
}

const POBLAR_CANAL = [
  { path: 'competencias', select: 'nombre' },
  { path: 'organizacion', select: 'nombre' },
  { path: 'videos', select: 'youtubeId titulo etiqueta duracion enTv partido competencia', populate: [{ path: 'competencia', select: 'nombre' }, { path: 'partido', select: 'fecha equipoLocal equipoVisitante', populate: [{ path: 'equipoLocal', select: 'nombre' }, { path: 'equipoVisitante', select: 'nombre' }] }] },
];

const conErrores = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'Ya hay un canal con ese slug' });
    if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
    console.error('[tv/canales]', err);
    return res.status(500).json({ error: 'Error interno' });
  }
};

/**
 * @swagger
 * /api/tv/canales:
 *   get:
 *     summary: Lista todos los canales (incluidos los inactivos). Sólo Super Admin.
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 *   post:
 *     summary: "Crea un canal: { nombre, slug?, descripcion?, activo?, orden?, videos?, competencias? }"
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 */
router.get('/canales', verificarToken, cargarRolDesdeBD, soloAdmin, conErrores(async (_req, res) => {
  res.json(await CanalTv.find().sort({ orden: 1, nombre: 1 }).populate(POBLAR_CANAL).lean());
}));

router.post('/canales', verificarToken, cargarRolDesdeBD, soloAdmin, conErrores(async (req, res) => {
  const { datos, error } = leerCanal(req.body);
  if (error) return res.status(400).json({ error });
  if (datos.orden === undefined) {
    const ultimo = await CanalTv.findOne().sort({ orden: -1 }).select('orden').lean();
    datos.orden = (ultimo?.orden ?? -1) + 1;
  }
  const canal = await CanalTv.create(datos);
  res.status(201).json(await CanalTv.findById(canal._id).populate(POBLAR_CANAL).lean());
}));

/**
 * @swagger
 * /api/tv/canales/orden:
 *   put:
 *     summary: "Reordena los canales: { ids: [canalId, ...] } en el orden nuevo. Sólo Super Admin."
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 */
/**
 * @swagger
 * /api/tv/canales/resolver-youtube:
 *   post:
 *     summary: "Link de un canal de YouTube (@handle, /channel/UC…) → { channelId, nombre }. Sólo Super Admin."
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 */
router.post('/canales/resolver-youtube', verificarToken, cargarRolDesdeBD, soloAdmin, async (req, res) => {
  try {
    res.json(await resolverCanalYoutube(req.body?.url));
  } catch (err) {
    res.status(err.status || 502).json({ error: err.status ? err.message : 'No se pudo consultar YouTube' });
  }
});

router.put('/canales/orden', verificarToken, cargarRolDesdeBD, soloAdmin, conErrores(async (req, res) => {
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || !ids.every(esId)) return res.status(400).json({ error: 'ids debe ser una lista de ids' });
  await CanalTv.bulkWrite(ids.map((id, orden) => ({ updateOne: { filter: { _id: id }, update: { $set: { orden } } } })));
  res.json(await CanalTv.find().sort({ orden: 1, nombre: 1 }).populate(POBLAR_CANAL).lean());
}));

/**
 * @swagger
 * /api/tv/canales/{id}:
 *   put:
 *     summary: Edita un canal (campos parciales). Sólo Super Admin.
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 *   delete:
 *     summary: Borra un canal (los videos quedan en el catálogo). Sólo Super Admin.
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 */
router.put('/canales/:id', verificarToken, cargarRolDesdeBD, soloAdmin, conErrores(async (req, res) => {
  if (!esId(req.params.id)) return res.status(400).json({ error: 'id inválido' });
  const { datos, error } = leerCanal(req.body, true);
  if (error) return res.status(400).json({ error });
  const canal = await CanalTv.findByIdAndUpdate(req.params.id, { $set: datos }, { new: true, runValidators: true }).populate(POBLAR_CANAL).lean();
  if (!canal) return res.status(404).json({ error: 'Canal no encontrado' });
  res.json(canal);
}));

/**
 * @swagger
 * /api/tv/vivos/{videoId}:
 *   put:
 *     summary: "Manda una transmisión en vivo a un canal: { canal: canalId | null }. Sólo Super Admin."
 *     description: |
 *       Ata esa transmisión (no la cuenta) a un canal; `null` la saca de donde estuviera. Siempre
 *       sigue saliendo en el canal fijo "En vivo". De paso limpia de todos los canales las
 *       asignaciones de vivos que ya terminaron. → la lista de canales actualizada.
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 */
router.put('/vivos/:videoId', verificarToken, cargarRolDesdeBD, soloAdmin, conErrores(async (req, res) => {
  const { videoId } = req.params;
  const destino = req.body?.canal ?? null;
  if (!/^[\w-]{11}$/.test(videoId)) return res.status(400).json({ error: 'videoId inválido' });
  if (destino !== null && !esId(destino)) return res.status(400).json({ error: 'canal inválido' });
  if (destino && !(await CanalTv.exists({ _id: destino }))) return res.status(404).json({ error: 'Canal no encontrado' });
  const { porYoutube } = await vivosAhora();
  const alAire = new Set([...porYoutube.values()].flat().map((v) => v.videoId));
  const conAsignados = await CanalTv.find({ $or: [{ 'vivosAsignados.0': { $exists: true } }, ...(destino ? [{ _id: destino }] : [])] })
    .select('vivosAsignados').lean();
  await CanalTv.bulkWrite(conAsignados.map((c) => {
    const quedan = (c.vivosAsignados || []).filter((id) => id !== videoId && alAire.has(id));
    if (String(c._id) === String(destino)) quedan.push(videoId);
    return { updateOne: { filter: { _id: c._id }, update: { $set: { vivosAsignados: quedan } } } };
  }));
  res.json(await CanalTv.find().sort({ orden: 1, nombre: 1 }).populate(POBLAR_CANAL).lean());
}));

router.delete('/canales/:id',verificarToken, cargarRolDesdeBD, soloAdmin, conErrores(async (req, res) => {
  if (!esId(req.params.id)) return res.status(400).json({ error: 'id inválido' });
  // El de una organización volvería a crearse solo.
  if (await CanalTv.exists({ _id: req.params.id, organizacion: { $ne: null } })) return res.status(409).json({ error: 'El canal de una organización no se borra: ocultalo' });
  const r = await CanalTv.deleteOne({ _id: req.params.id });
  if (!r.deletedCount) return res.status(404).json({ error: 'Canal no encontrado' });
  res.status(204).end();
}));

export default router;
