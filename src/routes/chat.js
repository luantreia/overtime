import express from 'express';
import mongoose from 'mongoose';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import MensajeChat, { RX_SALA_CHAT } from '../models/Chat/MensajeChat.js';
import { listar, publicar, reportar, borrar } from '../services/chatService.js';
import Video from '../models/Video/Video.js';
import CanalTv from '../models/Video/CanalTv.js';
import { vivosAhora } from './tv.js';

const router = express.Router();

/** Con token se valida (401 si venció, para que el cliente lo renueve); sin token pasa anónimo. */
const tokenOpcional = (req, res, next) => (req.headers.authorization ? verificarToken(req, res, next) : next());

const conErrores = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, codigo: err.codigo });
    console.error('[chat]', err);
    return res.status(500).json({ error: 'Error interno' });
  }
};

router.param('sala', (req, res, next, sala) =>
  RX_SALA_CHAT.test(sala) ? next() : res.status(400).json({ error: 'Sala inválida' }));
router.param('id', (req, res, next, id) =>
  mongoose.isValidObjectId(id) ? next() : res.status(400).json({ error: 'id inválido' }));

/**
 * Sólo se escribe en canales activos, videos de la TV y vivos al aire: si no, cualquiera podría inventar salas
 * que nadie ve ni modera. La de un vivo, ya abierta, sigue andando aunque YouTube no conteste.
 */
async function salaAbierta(sala) {
  if (sala === 'tv') return true;
  if (sala.startsWith('canal:')) return Boolean(await CanalTv.exists({ _id: sala.slice('canal:'.length), activo: true }));
  if (sala.startsWith('video:')) {
    const id = sala.slice('video:'.length);
    return Boolean(await Video.exists({ enTv: true, $or: [{ partido: id }, { _id: id, partido: null }] }));
  }
  if (await MensajeChat.exists({ sala })) return true;
  const { porYoutube } = await vivosAhora();
  const videoId = sala.slice('vivo:'.length);
  return [...porYoutube.values()].flat().some((v) => v.videoId === videoId);
}

/**
 * @swagger
 * /api/chat/{sala}/mensajes:
 *   get:
 *     summary: Últimos mensajes de una sala del chat público
 *     description: |
 *       `sala` es `canal:<id de CanalTv>`, `tv` (vista "Todo"), `vivo:<videoId>` o
 *       `video:<id del partido, o del video suelto>` (on demand). No pide login; con token, `mio` y `yaReporte` salen
 *       para esa cuenta. Los nuevos llegan por Socket.IO: emitir `chat:join` { sala } y escuchar
 *       `chat:mensaje`, `chat:reportado` y `chat:borrado`.
 *     tags: [Chat]
 *     responses:
 *       200:
 *         description: Mensajes, del más viejo al más nuevo
 *   post:
 *     summary: "Escribe en la sala: { texto }. Pide cuenta."
 *     tags: [Chat]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201:
 *         description: El mensaje creado
 *       429:
 *         description: Mensajes demasiado seguidos
 */
router.get('/:sala/mensajes', tokenOpcional, conErrores(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await listar(req.params.sala, req.user?.uid));
}));

router.post('/:sala/mensajes', verificarToken, conErrores(async (req, res) => {
  const { sala } = req.params;
  if (!(await salaAbierta(sala))) return res.status(404).json({ error: 'Este chat está cerrado' });
  res.status(201).json(await publicar({ sala, uid: req.user.uid, texto: req.body?.texto }));
}));

/**
 * @swagger
 * /api/chat/mensajes/{id}/reportes:
 *   post:
 *     summary: Reporta un mensaje (uno por cuenta). 1 reporte = aviso, 3 = se borra.
 *     tags: [Chat]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ estado: 'reportado' | 'borrado' }"
 *       403:
 *         description: "Email sin verificar (codigo: email_sin_verificar)"
 */
router.post('/mensajes/:id/reportes', verificarToken, conErrores(async (req, res) => {
  res.json(await reportar({ id: req.params.id, uid: req.user.uid }));
}));

/**
 * @swagger
 * /api/chat/mensajes/{id}:
 *   delete:
 *     summary: Borra un mensaje propio (o cualquiera, si es Super Admin)
 *     tags: [Chat]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       204:
 *         description: Borrado
 */
router.delete('/mensajes/:id', verificarToken, cargarRolDesdeBD, conErrores(async (req, res) => {
  await borrar({ id: req.params.id, uid: req.user.uid, esAdmin: req.user.rol === 'admin' });
  res.status(204).end();
}));

export default router;
