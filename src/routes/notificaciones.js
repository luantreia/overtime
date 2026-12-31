import express from 'express';
import mongoose from 'mongoose';
import verificarToken from '../middleware/authMiddleware.js';
import { validarObjectId } from '../middleware/validacionObjectId.js';
import SolicitudEdicion from '../models/SolicitudEdicion.js';
import Notificacion, { APPS_NOTIFICACION } from '../models/Notificacion.js';
import { getPaginationParams } from '../utils/pagination.js';
import { aPayloadSocket } from '../services/notificacionService.js';

const router = express.Router();

/**
 * Avisos de «esperan tu respuesta» cuyo pedido ya se resolvió o se borró: no se muestran ni se
 * cuentan. Se mira al leer porque los pedidos se cierran desde muchos lados.
 */
async function pedidosYaResueltos(usuario) {
  const ids = await Notificacion.distinct('entidadId', { usuario, tipo: 'solicitud-pendiente', entidad: 'solicitud' });
  if (!ids.length) return {};
  const abiertos = await SolicitudEdicion.find({ _id: { $in: ids.filter((id) => mongoose.isValidObjectId(id)) }, estado: 'pendiente' }).distinct('_id');
  const siguen = new Set(abiertos.map(String));
  const resueltos = ids.filter((id) => !siguen.has(String(id)));
  return resueltos.length ? { $nor: [{ tipo: 'solicitud-pendiente', entidad: 'solicitud', entidadId: { $in: resueltos } }] } : {};
}

/** `?app=organizaciones`: sólo los avisos que se abren en esa app. */
const deLaApp = (req) => (APPS_NOTIFICACION.includes(req.query.app) ? { app: req.query.app } : {});

/**
 * @swagger
 * tags:
 *   name: Notificaciones
 *   description: Avisos del usuario (convocatorias, respuestas, solicitudes)
 */

/**
 * @swagger
 * /api/notificaciones:
 *   get:
 *     summary: Bandeja del usuario, más recientes primero
 *     tags: [Notificaciones]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: page
 *         schema: { type: integer, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 20, maximum: 1000 }
 *       - in: query
 *         name: soloNoLeidas
 *         schema: { type: boolean, default: false }
 *     responses:
 *       200:
 *         description: Lista paginada
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 items:
 *                   type: array
 *                   items:
 *                     type: object
 *                     description: _id, tipo, titulo, mensaje, link, app (manager|dt), entidad, entidadId, leida, createdAt
 *                 total: { type: integer }
 *                 noLeidas: { type: integer, description: Cantidad total no leída, sin filtrar }
 *                 page: { type: integer }
 *                 limit: { type: integer }
 *                 pages: { type: integer }
 */
router.get('/', verificarToken, async (req, res) => {
  try {
    const { page, limit, skip } = getPaginationParams(req);
    const usuario = req.user.uid;
    const base = { usuario, ...deLaApp(req), ...await pedidosYaResueltos(usuario) };
    const filtro = { ...base };
    if (req.query.soloNoLeidas === 'true') filtro.leida = false;

    const [total, noLeidas, items] = await Promise.all([
      Notificacion.countDocuments(filtro),
      Notificacion.countDocuments({ ...base, leida: false }),
      Notificacion.find(filtro).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    ]);

    res.json({
      items: items.map(aPayloadSocket),
      total,
      noLeidas,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (error) {
    console.error('Error listando notificaciones:', error);
    res.status(500).json({ message: 'Error al obtener notificaciones' });
  }
});

/**
 * @swagger
 * /api/notificaciones/leidas:
 *   patch:
 *     summary: Marca todas las notificaciones del usuario como leídas
 *     tags: [Notificaciones]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Cantidad de notificaciones que cambiaron
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 modificadas: { type: integer }
 */
// Declarada antes de /:id/leida por claridad; no hay colisión de rutas.
router.patch('/leidas', verificarToken, async (req, res) => {
  try {
    const r = await Notificacion.updateMany({ usuario: req.user.uid, ...deLaApp(req), leida: false }, { $set: { leida: true } });
    res.json({ modificadas: r.modifiedCount ?? 0 });
  } catch (error) {
    console.error('Error marcando notificaciones:', error);
    res.status(500).json({ message: 'Error al marcar las notificaciones' });
  }
});

/**
 * @swagger
 * /api/notificaciones/{id}/leida:
 *   patch:
 *     summary: Marca una notificación del usuario como leída
 *     tags: [Notificaciones]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Notificación actualizada
 *       404:
 *         description: No existe o no es del usuario
 */
router.patch('/:id/leida', validarObjectId, verificarToken, async (req, res) => {
  try {
    const n = await Notificacion.findOneAndUpdate(
      { _id: req.params.id, usuario: req.user.uid },
      { $set: { leida: true } },
      { new: true }
    ).lean();
    if (!n) return res.status(404).json({ message: 'Notificación no encontrada' });
    res.json(aPayloadSocket(n));
  } catch (error) {
    console.error('Error marcando notificación:', error);
    res.status(500).json({ message: 'Error al marcar la notificación' });
  }
});

export default router;
