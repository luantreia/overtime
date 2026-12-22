import express from 'express';
import PropuestaIngesta, { TIPOS_ENTIDAD } from '../models/PropuestaIngesta.js';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import { soloAdmin } from '../middleware/soloAdmin.js';
import { validarObjectId } from '../middleware/validacionObjectId.js';
import { AuditoriaService } from '../services/auditoriaService.js';
import {
    puedeAprobar,
    puedeRechazar,
    filtroBloquePendiente,
    cambioAprobacion,
    cambioRechazo,
    motivoValido,
} from '../utils/transicionesPropuesta.js';

const router = express.Router();

// Todas las rutas son solo para admin global. La ingesta no tiene vista pública.
const protegida = [verificarToken, cargarRolDesdeBD, soloAdmin];

/**
 * @swagger
 * tags:
 *   name: Propuestas de ingesta
 *   description: Staging de datos importados. Un admin revisa por bloque antes de cargar.
 */

/**
 * @swagger
 * /api/propuestas-ingesta:
 *   get:
 *     summary: Lista propuestas de ingesta con filtros opcionales
 *     tags: [Propuestas de ingesta]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: lote
 *         schema: { type: string }
 *       - in: query
 *         name: bloque
 *         schema: { type: string }
 *       - in: query
 *         name: estado
 *         schema: { type: string, enum: [propuesta, aprobada, rechazada, cargada, error] }
 *       - in: query
 *         name: tipo
 *         schema: { type: string, enum: [organizacion, competencia, temporada, fase, equipo, jugador, jugadorEquipo, partido] }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 100, maximum: 500 }
 *     responses:
 *       200: { description: Lista de propuestas }
 *       403: { description: Solo admin global }
 */
router.get('/', ...protegida, async (req, res) => {
    const filtro = {};
    const { lote, bloque, estado, tipo } = req.query;

    if (lote) filtro.lote = String(lote);
    if (bloque) filtro.bloque = String(bloque);
    if (estado) filtro.estado = String(estado);
    if (tipo) {
        if (!TIPOS_ENTIDAD.includes(String(tipo))) {
            return res.status(400).json({ error: 'tipo inválido', codigo: 'TIPO_INVALIDO', detalle: { permitidos: TIPOS_ENTIDAD } });
        }
        filtro.tipo = String(tipo);
    }

    const limit = Math.min(Number(req.query.limit) || 100, 500);
    const items = await PropuestaIngesta.find(filtro).sort({ bloque: 1, createdAt: 1 }).limit(limit).lean();
    res.json(items);
});

/**
 * @swagger
 * /api/propuestas-ingesta/bloques:
 *   get:
 *     summary: Resumen por bloque (cuántas propuestas hay en cada estado)
 *     tags: [Propuestas de ingesta]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: lote
 *         schema: { type: string }
 *     responses:
 *       200: { description: Conteos por bloque y estado }
 */
router.get('/bloques', ...protegida, async (req, res) => {
    const match = {};
    if (req.query.lote) match.lote = String(req.query.lote);

    const filas = await PropuestaIngesta.aggregate([
        { $match: match },
        { $group: { _id: { bloque: '$bloque', estado: '$estado' }, cantidad: { $sum: 1 } } },
        { $sort: { '_id.bloque': 1 } },
    ]);

    // Una fila por bloque, con un contador por estado.
    const porBloque = new Map();
    for (const f of filas) {
        const { bloque, estado } = f._id;
        if (!porBloque.has(bloque)) porBloque.set(bloque, { bloque, total: 0, estados: {} });
        const entrada = porBloque.get(bloque);
        entrada.estados[estado] = f.cantidad;
        entrada.total += f.cantidad;
    }
    res.json([...porBloque.values()]);
});

/**
 * @swagger
 * /api/propuestas-ingesta/{id}/aprobar:
 *   patch:
 *     summary: Aprueba una propuesta. No la carga a producción todavía.
 *     tags: [Propuestas de ingesta]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: Propuesta aprobada }
 *       404: { description: No existe }
 *       409: { description: Ya no está pendiente }
 */
router.patch('/:id/aprobar', ...protegida, validarObjectId, async (req, res) => {
    const propuesta = await PropuestaIngesta.findById(req.params.id);
    if (!propuesta) return res.status(404).json({ error: 'Propuesta no encontrada', codigo: 'NO_ENCONTRADA', detalle: null });
    if (!puedeAprobar(propuesta.estado)) {
        return res.status(409).json({ error: `La propuesta ya está ${propuesta.estado}`, codigo: 'ESTADO_INVALIDO', detalle: { estado: propuesta.estado } });
    }

    const cambios = cambioAprobacion({ usuarioId: req.user.id, ahora: new Date() });
    Object.assign(propuesta, cambios);
    await propuesta.save();

    await AuditoriaService.registrar(req.user.id, 'PropuestaIngesta', propuesta._id, 'aprobar', cambios, req);
    res.json(propuesta);
});

/**
 * @swagger
 * /api/propuestas-ingesta/{id}/rechazar:
 *   patch:
 *     summary: Rechaza una propuesta con motivo obligatorio
 *     tags: [Propuestas de ingesta]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [motivo]
 *             properties:
 *               motivo: { type: string }
 *     responses:
 *       200: { description: Propuesta rechazada }
 *       400: { description: Falta el motivo }
 *       404: { description: No existe }
 *       409: { description: Ya no está pendiente }
 */
router.patch('/:id/rechazar', ...protegida, validarObjectId, async (req, res) => {
    const { motivo } = req.body || {};
    if (!motivoValido(motivo)) {
        return res.status(400).json({ error: 'Falta el motivo del rechazo', codigo: 'MOTIVO_REQUERIDO', detalle: null });
    }

    const propuesta = await PropuestaIngesta.findById(req.params.id);
    if (!propuesta) return res.status(404).json({ error: 'Propuesta no encontrada', codigo: 'NO_ENCONTRADA', detalle: null });
    if (!puedeRechazar(propuesta.estado)) {
        return res.status(409).json({ error: `La propuesta ya está ${propuesta.estado}`, codigo: 'ESTADO_INVALIDO', detalle: { estado: propuesta.estado } });
    }

    const cambios = cambioRechazo({ usuarioId: req.user.id, ahora: new Date(), motivo: motivo.trim() });
    Object.assign(propuesta, cambios);
    await propuesta.save();

    await AuditoriaService.registrar(req.user.id, 'PropuestaIngesta', propuesta._id, 'rechazar', cambios, req);
    res.json(propuesta);
});

/**
 * @swagger
 * /api/propuestas-ingesta/bloque/aprobar:
 *   post:
 *     summary: Aprueba todas las propuestas pendientes de un bloque
 *     tags: [Propuestas de ingesta]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [lote, bloque]
 *             properties:
 *               lote: { type: string }
 *               bloque: { type: string }
 *     responses:
 *       200: { description: Cantidad aprobada }
 *       400: { description: Faltan lote o bloque }
 */
router.post('/bloque/aprobar', ...protegida, async (req, res) => {
    const { lote, bloque } = req.body || {};
    if (!lote || !bloque) {
        return res.status(400).json({ error: 'Faltan lote o bloque', codigo: 'FILTRO_INCOMPLETO', detalle: null });
    }

    const ahora = new Date();
    const resultado = await PropuestaIngesta.updateMany(
        filtroBloquePendiente(String(lote), String(bloque)),
        { $set: cambioAprobacion({ usuarioId: req.user.id, ahora }) },
    );

    await AuditoriaService.registrar(req.user.id, 'PropuestaIngesta', null, 'aprobar-bloque',
        { lote, bloque, cantidad: resultado.modifiedCount }, req);
    res.json({ aprobadas: resultado.modifiedCount });
});

/**
 * @swagger
 * /api/propuestas-ingesta/bloque/rechazar:
 *   post:
 *     summary: Rechaza todas las propuestas pendientes de un bloque, con motivo
 *     tags: [Propuestas de ingesta]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [lote, bloque, motivo]
 *             properties:
 *               lote: { type: string }
 *               bloque: { type: string }
 *               motivo: { type: string }
 *     responses:
 *       200: { description: Cantidad rechazada }
 *       400: { description: Faltan datos }
 */
router.post('/bloque/rechazar', ...protegida, async (req, res) => {
    const { lote, bloque, motivo } = req.body || {};
    if (!lote || !bloque) {
        return res.status(400).json({ error: 'Faltan lote o bloque', codigo: 'FILTRO_INCOMPLETO', detalle: null });
    }
    if (!motivoValido(motivo)) {
        return res.status(400).json({ error: 'Falta el motivo del rechazo', codigo: 'MOTIVO_REQUERIDO', detalle: null });
    }

    const ahora = new Date();
    const resultado = await PropuestaIngesta.updateMany(
        filtroBloquePendiente(String(lote), String(bloque)),
        { $set: cambioRechazo({ usuarioId: req.user.id, ahora, motivo: motivo.trim() }) },
    );

    await AuditoriaService.registrar(req.user.id, 'PropuestaIngesta', null, 'rechazar-bloque',
        { lote, bloque, motivo: motivo.trim(), cantidad: resultado.modifiedCount }, req);
    res.json({ rechazadas: resultado.modifiedCount });
});

export default router;
