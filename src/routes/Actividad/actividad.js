import express from 'express';
import Actividad from '../../models/Actividad/Actividad.js';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import { actualizar, crear, eliminar, visiblesPara } from '../../services/actividadesService.js';

const router = express.Router();

const manejar = (fn, porDefecto) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (!error.status) console.error(porDefecto, error);
    res.status(error.status ?? 500).json({ error: error.status ? error.message : porDefecto });
  }
};

/**
 * @swagger
 * tags:
 *   name: Actividades
 *   description: Gestión de actividades (jornadas, lod, talleres, eventos)
 */

// Listar actividades
/**
 * @swagger
 * /api/actividades:
 *   get:
 *     summary: Lista actividades
 *     tags: [Actividades]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: sede
 *         schema:
 *           type: string
 *           format: ObjectId
 *       - in: query
 *         name: organizacion
 *         schema:
 *           type: string
 *           format: ObjectId
 *       - in: query
 *         name: tipo
 *         schema:
 *           type: string
 *       - in: query
 *         name: desde
 *         schema:
 *           type: string
 *           format: date-time
 *       - in: query
 *         name: hasta
 *         schema:
 *           type: string
 *           format: date-time
 *     responses:
 *       200:
 *         description: Lista de actividades
 *       500:
 *         description: Error al obtener actividades
 */
router.get('/', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const { sede, organizacion, tipo, desde, hasta } = req.query;
    const filtro = await visiblesPara(req.user, organizacion);
    if (sede) filtro.sede = sede;
    if (organizacion) filtro.organizacion = organizacion;
    if (tipo) filtro.tipo = tipo;
    if (desde || hasta) {
      filtro.fechaInicio = {};
      if (desde) filtro.fechaInicio.$gte = new Date(desde);
      if (hasta) filtro.fechaInicio.$lte = new Date(hasta);
    }

    const actividades = await Actividad.find(filtro).sort({ fechaInicio: 1 }).lean();
    res.json(actividades);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener actividades' });
  }
});

/**
 * GET /api/actividades/publicas?sede=<id>&organizacion=<id>&tipo=<tipo>&desde=<iso>&hasta=<iso>
 * Sin sesión: lo que ve cualquiera en Public (ej. la página de una sede). Sólo las marcadas como
 * públicas, sin la lista de jugadores anotados ni datos internos. Va antes de '/:id'.
 */
router.get('/publicas', async (req, res) => {
  try {
    const { sede, organizacion, tipo, desde, hasta } = req.query;
    const filtro = { visibilidadPublica: { $ne: false } };
    if (sede) filtro.sede = sede;
    if (organizacion) filtro.organizacion = organizacion;
    if (tipo) filtro.tipo = tipo;
    if (desde || hasta) {
      filtro.fechaInicio = {};
      if (desde) filtro.fechaInicio.$gte = new Date(desde);
      if (hasta) filtro.fechaInicio.$lte = new Date(hasta);
    }
    const actividades = await Actividad.find(filtro)
      .select('-jugadores -creadoPor -administradores')
      .sort({ fechaInicio: 1 })
      .limit(200)
      .lean();
    res.json(actividades);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener actividades' });
  }
});

// Obtener actividad por ID
/**
 * @swagger
 * /api/actividades/{id}:
 *   get:
 *     summary: Obtiene una actividad por ID
 *     tags: [Actividades]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Actividad obtenida
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error al obtener actividad
 */
router.get('/:id', validarObjectId, verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const actividad = await Actividad.findOne({ _id: req.params.id, ...(await visiblesPara(req.user)) }).lean();
    if (!actividad) return res.status(404).json({ error: 'Actividad no encontrada' });
    res.json(actividad);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener actividad' });
  }
});

// Crear actividad (quien carga actividades de esa organización, o el admin de Overtime)
/**
 * @swagger
 * /api/actividades:
 *   post:
 *     summary: Crea una nueva actividad
 *     tags: [Actividades]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [nombre, tipo, fechaInicio, fechaFin]
 *             properties:
 *               nombre:
 *                 type: string
 *               tipo:
 *                 type: string
 *                 enum: [lod, recreativo, jornada, evento, taller]
 *               sede:
 *                 type: string
 *                 format: ObjectId
 *               ubicacion:
 *                 type: string
 *               organizacion:
 *                 type: string
 *                 format: ObjectId
 *               fechaInicio:
 *                 type: string
 *                 format: date-time
 *               fechaFin:
 *                 type: string
 *                 format: date-time
 *               abiertoA:
 *                 type: string
 *                 enum: [cualquiera, inscriptos, solo_competencia]
 *               permiteEspectadores:
 *                 type: boolean
 *               descripcion:
 *                 type: string
 *               visibilidadPublica:
 *                 type: boolean
 *     responses:
 *       201:
 *         description: Actividad creada
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 */
router.post('/', verificarToken, cargarRolDesdeBD, manejar(async (req, res) => {
  res.status(201).json(await crear(Actividad, 'unica', req.body, req.user));
}, 'Error al crear actividad'));

// Actualizar actividad (quien carga actividades de esa organización, o el admin de Overtime)
/**
 * @swagger
 * /api/actividades/{id}:
 *   put:
 *     summary: Actualiza una actividad
 *     tags: [Actividades]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Actividad actualizada
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.put('/:id', validarObjectId, verificarToken, cargarRolDesdeBD, manejar(async (req, res) => {
  res.json(await actualizar(Actividad, 'unica', req.params.id, req.body, req.user));
}, 'Error al actualizar actividad'));

// Eliminar actividad (quien carga actividades de esa organización, o el admin de Overtime)
/**
 * @swagger
 * /api/actividades/{id}:
 *   delete:
 *     summary: Elimina una actividad
 *     tags: [Actividades]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Actividad eliminada
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.delete('/:id', validarObjectId, verificarToken, cargarRolDesdeBD, manejar(async (req, res) => {
  await eliminar(Actividad, 'unica', req.params.id, req.user);
  res.json({ mensaje: 'Actividad eliminada' });
}, 'Error al eliminar actividad'));

export default router;
