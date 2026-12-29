import express from 'express';
import mongoose from 'mongoose';
import rateLimit from 'express-rate-limit';
import verificarToken from '../middleware/authMiddleware.js';
import { estadisticas, sumarVista, misMeGusta, marcarMeGusta } from '../services/interaccionTvService.js';

/** Reproducciones y me gusta de Overtime TV. Se monta en /api/tv junto con routes/tv.js. */
const router = express.Router();

/** Con token se valida (401 si venció, para que el cliente lo renueve); sin token pasa anónimo. */
const tokenOpcional = (req, res, next) => (req.headers.authorization ? verificarToken(req, res, next) : next());

// Holgado a propósito: en un torneo muchos comparten el wifi.
const limiteVistas = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas reproducciones desde esta conexión' },
});

const conErrores = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error('[tv/interaccion]', err);
    return res.status(500).json({ error: 'Error interno' });
  }
};

router.param('item', (req, res, next, item) =>
  /^[a-f0-9]{24}$/.test(item) && mongoose.isValidObjectId(item) ? next() : res.status(400).json({ error: 'id inválido' }));

/**
 * @swagger
 * /api/tv/estadisticas:
 *   get:
 *     summary: Reproducciones y me gusta de los videos de la TV
 *     description: Sólo vienen los videos que tienen algo; los demás están en cero. La clave es el `_id` del item de `/api/tv/videos`.
 *     tags: [TV]
 *     responses:
 *       200:
 *         description: "{ [item]: { vistas, meGusta } }"
 * /api/tv/me-gusta:
 *   get:
 *     summary: Videos que le gustaron a la cuenta, del más nuevo al más viejo
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "string[] (ids de item)"
 */
router.get('/estadisticas', conErrores(async (_req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.json(await estadisticas());
}));

router.get('/me-gusta', verificarToken, conErrores(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await misMeGusta(req.user.uid));
}));

/**
 * @swagger
 * /api/tv/videos/{item}/vistas:
 *   post:
 *     summary: Suma una reproducción (30 segundos vistos)
 *     description: |
 *       Una por persona, video y día, on demand o en la programación de un canal. No pide login:
 *       sin token hay que mandar `{ navegador }`, un id al azar que guarda el cliente.
 *     tags: [TV]
 *     responses:
 *       200:
 *         description: "{ contada: boolean } (false si ya había contado hoy)"
 */
router.post('/videos/:item/vistas', limiteVistas, tokenOpcional, conErrores(async (req, res) => {
  res.json({ contada: await sumarVista({ item: req.params.item, uid: req.user?.uid, navegador: req.body?.navegador }) });
}));

/**
 * @swagger
 * /api/tv/videos/{item}/me-gusta:
 *   put:
 *     summary: Marca me gusta (uno por cuenta; repetirlo no cambia nada)
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ gusta: true, meGusta: total }"
 *   delete:
 *     summary: Saca el me gusta
 *     tags: [TV]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ gusta: false, meGusta: total }"
 */
router.put('/videos/:item/me-gusta', verificarToken, conErrores(async (req, res) => {
  res.json(await marcarMeGusta({ item: req.params.item, uid: req.user.uid, gusta: true }));
}));
router.delete('/videos/:item/me-gusta', verificarToken, conErrores(async (req, res) => {
  res.json(await marcarMeGusta({ item: req.params.item, uid: req.user.uid, gusta: false }));
}));

export default router;
