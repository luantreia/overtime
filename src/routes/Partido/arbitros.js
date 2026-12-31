import express from 'express';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import { arbitrosDeOrganizacion, miArbitraje, postularse, responderPostulacion, retirarPostulacion } from '../../services/arbitrosService.js';
import { anotarse, arbitrajeDelEquipo, bajarse, elegirPersonas } from '../../services/designacionArbitralService.js';
import { choquesDeHorario } from '../../services/cuerpoArbitralService.js';

const router = express.Router();
router.use(verificarToken, cargarRolDesdeBD);

/** Los errores con `status` ya traen un mensaje para mostrar. */
const con = (tarea) => async (req, res) => {
  try {
    res.json(await tarea(req) ?? { ok: true });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error('Error en árbitros:', error);
    return res.status(500).json({ error: 'No pudimos completar el pedido. Probá de nuevo.' });
  }
};

/**
 * @swagger
 * tags:
 *   name: Arbitros
 *   description: Quién arbitra - árbitros de cada organización, postulaciones y equipos designados
 */

/**
 * @swagger
 * /api/arbitros/mio:
 *   get:
 *     summary: Mis próximos partidos para arbitrar, los de mis equipos, mi historial y dónde ofrecerme
 *     tags: [Arbitros]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Mi arbitraje }
 */
router.get('/mio', con((req) => miArbitraje(req.user.uid)));

/**
 * @swagger
 * /api/arbitros/postulaciones:
 *   post:
 *     summary: Me ofrezco para arbitrar en una organización
 *     tags: [Arbitros]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Pedido enviado }
 *       403: { description: Falta confirmar el email }
 *       409: { description: Ya es parte de la organización }
 */
router.post('/postulaciones', con((req) => postularse({ organizacionId: req.body?.organizacion, uid: req.user.uid })));

/**
 * @swagger
 * /api/arbitros/postulaciones/{id}:
 *   delete:
 *     summary: Retiro mi pedido a esa organización
 *     tags: [Arbitros]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Retirado }
 */
router.delete('/postulaciones/:id', validarObjectId, con(async (req) => { await retirarPostulacion({ organizacionId: req.params.id, uid: req.user.uid }); }));

/**
 * @swagger
 * /api/arbitros/organizacion/{id}:
 *   get:
 *     summary: Los árbitros de la organización, quienes se ofrecen y los próximos partidos con su cuerpo arbitral
 *     tags: [Arbitros]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Página de árbitros }
 *       403: { description: Sin permiso }
 */
router.get('/organizacion/:id', validarObjectId, con((req) => arbitrosDeOrganizacion({ organizacionId: req.params.id, uid: req.user.uid, rol: req.user.rol })));

/**
 * @swagger
 * /api/arbitros/organizacion/{id}/postulaciones/{miembroId}:
 *   post:
 *     summary: Acepta o rechaza a quien se ofreció
 *     tags: [Arbitros]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *       - { in: path, name: miembroId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Respondido }
 *       409: { description: Ya no está pendiente }
 */
router.post('/organizacion/:id/postulaciones/:miembroId', validarObjectId, con((req) => responderPostulacion({
  organizacionId: req.params.id, miembroId: req.params.miembroId, acepta: req.body?.acepta === true, uid: req.user.uid, rol: req.user.rol,
})));

/**
 * @swagger
 * /api/arbitros/equipo/{id}:
 *   get:
 *     summary: Los partidos que le toca arbitrar a un equipo y quién va a cada uno
 *     tags: [Arbitros]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Designaciones del equipo }
 *       403: { description: No es parte del equipo }
 */
router.get('/equipo/:id', validarObjectId, con((req) => arbitrajeDelEquipo({ equipoId: req.params.id, uid: req.user.uid, rol: req.user.rol })));

/**
 * @swagger
 * /api/arbitros/designaciones/{id}/personas:
 *   put:
 *     summary: El staff del equipo elige quién va a cada puesto
 *     tags: [Arbitros]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Guardado, con avisos si alguien tiene otro partido a esa hora }
 */
router.put('/designaciones/:id/personas', validarObjectId, con(async (req) => {
  const partido = await elegirPersonas({ id: req.params.id, personas: req.body?.personas, uid: req.user.uid, rol: req.user.rol });
  return { ok: true, avisos: await choquesDeHorario([partido]) };
}));

/**
 * @swagger
 * /api/arbitros/designaciones/{id}/yo:
 *   post:
 *     summary: Me anoto en un puesto que pone mi equipo
 *     tags: [Arbitros]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Anotado }
 *       409: { description: El lugar ya está tomado }
 *   delete:
 *     summary: Me bajo del puesto que tomé por mi equipo
 *     tags: [Arbitros]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Listo }
 */
router.post('/designaciones/:id/yo', validarObjectId, con((req) => anotarse({ id: req.params.id, rol: req.body?.rol, uid: req.user.uid })));
router.delete('/designaciones/:id/yo', validarObjectId, con((req) => bajarse({ id: req.params.id, uid: req.user.uid })));

export default router;
