//  /routes/setPartido.js

import { sinCamposProtegidos } from '../utils/camposProtegidos.js';
import express from 'express';
import { recalcularMarcadorDelPartido } from '../services/planillaOficializacionService.js';
import SetPartido from '../models/Partido/SetPartido.js';
import Partido from '../models/Partido/Partido.js';
import Competencia from '../models/Competencia/Competencia.js';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../middleware/validacionObjectId.js';
import TimerManager from '../services/TimerManager.js';
import { ubicarDesdeConsola } from '../services/relojEnVivoService.js';
import EstadisticasJugadorSet from '../models/Jugador/EstadisticasJugadorSet.js';
import { recalcularAgregadosDeJugadorPartido } from '../utils/estadisticasAggregator.js';
import { requireMatchPermission } from '../middleware/requireMatchPermission.js';
import { hasMatchPermission } from '../services/matchPermissionService.js';

// hasMatchPermission es un superconjunto estricto de lo que validaba esta función a mano
// (admin global, creador del partido, creador y administradores de la competencia) y además
// contempla a los administradores del partido, a los miembros de la organización con
// `matches.approve`, y a los planilleros/mesa con asignación vigente — que si no podían crear
// un set pero no cerrarlo.
async function puedeModificarSet(partidoId, uid, rol) {
  return hasMatchPermission({
    partidoId: String(partidoId),
    usuarioId: uid,
    rolGlobal: rol,
    permission: 'match.sets',
  });
}

const router = express.Router();

/**
 * @swagger
 * tags:
 *   name: SetPartido
 *   description: Gestión de sets dentro de un partido
 */

// GET /api/set-partido?partido=...
/**
 * @swagger
 * /api/set-partido:
 *   get:
 *     summary: Lista los sets de un partido
 *     tags: [SetPartido]
 *     parameters:
 *       - in: query
 *         name: partido
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Lista de sets
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/SetPartido'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       500:
 *         description: Error del servidor
 */
router.get('/', async (req, res) => {
  const { partido } = req.query;
  if (!partido) return res.status(400).json({ error: 'Falta el parámetro partido' });

  try {
    const sets = await SetPartido.find({ partido }).sort('numeroSet').lean();
    res.json(sets);
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener los sets' });
  }
});

// GET /api/set-partido/:id
/**
 * @swagger
 * /api/set-partido/{id}:
 *   get:
 *     summary: Obtiene un set por ID
 *     tags: [SetPartido]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Set obtenido
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SetPartido'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
router.get('/:id', validarObjectId, async (req, res) => {
  try {
    const set = await SetPartido.findById(req.params.id).lean();
    if (!set) return res.status(404).json({ error: 'Set no encontrado' });
    res.json(set);
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener el set' });
  }
});

// POST /api/set-partido
/**
 * @swagger
 * /api/set-partido:
 *   post:
 *     summary: Crea un nuevo set para un partido
 *     tags: [SetPartido]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [partido, numeroSet]
 *             properties:
 *               partido:
 *                 type: string
 *                 format: ObjectId
 *               numeroSet:
 *                 type: number
 *               ganadorSet:
 *                 type: string
 *                 enum: [local, visitante, empate, pendiente]
 *               estadoSet:
 *                 type: string
 *                 enum: [en_juego, finalizado]
 *     responses:
 *       201:
 *         description: Set creado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SetPartido'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
router.post(
  '/',
  verificarToken,
  cargarRolDesdeBD,
  // Antes esta ruta solo pedía estar logueado: cualquier usuario registrado podía crear, editar
  // y borrar sets de cualquier partido. Ahora exige `match.sets`, que tienen el organizador, el
  // creador/admins del partido y los planilleros/mesa con asignación vigente.
  requireMatchPermission({
    permission: 'match.sets',
    resolvePartidoId: (req) => req.body?.partido,
    missingMessage: 'Se requiere el partido para validar permisos',
  }),
  async (req, res) => {
    try {
      const { partido, numeroSet } = req.body;
      if (!partido || !numeroSet) {
        return res.status(400).json({ error: 'Faltan datos obligatorios' });
      }

      // Validar que el partido exista
      const partidoObj = await Partido.findById(partido);
      if (!partidoObj) return res.status(404).json({ error: 'Partido no encontrado' });

      const nuevoSet = new SetPartido({
        ...req.body,
        creadoPor: req.user.uid,
      });

      const guardado = await nuevoSet.save();
      
      // Reload timer manager to pick up new set
      // This ensures the server knows about the new active set and resets timers
      await TimerManager.reloadMatch(partido);
      
      res.status(201).json(guardado);
    } catch (err) {
      res.status(400).json({ error: err.message || 'Error al crear set' });
    }
  }
);

// PUT /api/set-partido/:id
/**
 * @swagger
 * /api/set-partido/{id}:
 *   put:
 *     summary: Actualiza un set
 *     tags: [SetPartido]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/SetPartido'
 *     responses:
 *       200:
 *         description: Set actualizado
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.put(
  '/:id',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  async (req, res) => {
    try {
      const set = await SetPartido.findById(req.params.id);
      if (!set) return res.status(404).json({ error: 'Set no encontrado' });

      if (!await puedeModificarSet(set.partido, req.user.uid, req.user.rol)) {
        return res.status(403).json({ error: 'No tenés permisos para modificar sets de este partido' });
      }

      Object.assign(set, sinCamposProtegidos(req.body, ['partido']));
      const actualizado = await set.save();
      
      // If the set status changed to 'finalizado', pause only the set timer and save duration stats
      if (req.body.estadoSet === 'finalizado' || req.body.ganadorSet) {
          await TimerManager.pauseSetOnly(set.partido, true); // true = isFinishing
      }
      
      await TimerManager.reloadMatch(set.partido);
      // Corrección de un set en un partido ya finalizado: que llegue al marcador y a la tabla.
      await recalcularMarcadorDelPartido(set.partido);
      res.json(actualizado);
      // Un set de la consola que se cerró: su tiempo en el eje del partido (hora real → video).
      if (actualizado.iniciadoEn && actualizado.finalizadoEn) {
        ubicarDesdeConsola(set.partido).catch((e) => console.error('[consola] no se pudo ubicar el set', e.message));
      }
    } catch (err) {
      res.status(400).json({ error: err.message || 'Error al actualizar el set' });
    }
  }
);

// DELETE /api/set-partido/:id
/**
 * @swagger
 * /api/set-partido/{id}:
 *   delete:
 *     summary: Elimina un set
 *     tags: [SetPartido]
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
 *         description: Set eliminado correctamente
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
router.delete(
  '/:id',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  async (req, res) => {
    try {
      const set = await SetPartido.findById(req.params.id);
      if (!set) return res.status(404).json({ error: 'Set no encontrado' });

      if (!await puedeModificarSet(set.partido, req.user.uid, req.user.rol)) {
        return res.status(403).json({ error: 'No tenés permisos para eliminar sets de este partido' });
      }

      // Las estadísticas del set se van con él. Si quedaran huérfanas seguirían
      // sumando en los totales: el aggregator agrupa por jugadorPartido, no por
      // set, así que no se entera de que el set dejó de existir.
      const statsDelSet = await EstadisticasJugadorSet.find({ set: set._id })
        .select('jugadorPartido')
        .lean();

      await EstadisticasJugadorSet.deleteMany({ set: set._id });
      await set.deleteOne();

      const jugadorPartidoIds = new Set(
        statsDelSet.map((s) => s.jugadorPartido).filter(Boolean).map(String)
      );
      for (const jugadorPartidoId of jugadorPartidoIds) {
        await recalcularAgregadosDeJugadorPartido(jugadorPartidoId, req.user.uid);
      }

      await TimerManager.reloadMatch(set.partido);
      res.json({ mensaje: 'Set eliminado correctamente' });
    } catch (err) {
      res.status(500).json({ error: 'Error al eliminar el set' });
    }
  }
);

export default router;
