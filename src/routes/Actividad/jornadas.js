import express from 'express';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import { asignarPersona, avisar, crear, detalle, editar, eliminar, guardarPrograma, listar, sortearArbitros, suspender } from '../../services/jornadasService.js';

const router = express.Router();
router.use(verificarToken, cargarRolDesdeBD);

/** Los errores con `status` ya traen un mensaje para mostrar. */
const con = (tarea) => async (req, res) => {
  try {
    res.json(await tarea(req) ?? { ok: true });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error('Error en jornadas:', error);
    return res.status(500).json({ error: 'No pudimos completar el pedido. Probá de nuevo.' });
  }
};
const verla = async (req) => detalle({ jornadaId: req.params.id, user: req.user });

/**
 * @swagger
 * tags:
 *   name: Jornadas
 *   description: Un día de cancha con partidos de varias competencias
 * /api/jornadas:
 *   get:
 *     summary: Jornadas de una organización y cuántos partidos le quedan sin fecha
 *     tags: [Jornadas]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: organizacion, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Jornadas }
 *   post:
 *     summary: Crea una jornada (día, sedes con sus canchas y minutos por partido)
 *     tags: [Jornadas]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Jornada creada }
 */
router.get('/', con((req) => listar({ organizacionId: req.query.organizacion, user: req.user })));
router.post('/', con(async (req) => ({ _id: String((await crear({ body: req.body, user: req.user }))._id) })));

/**
 * @swagger
 * /api/jornadas/{id}:
 *   get:
 *     summary: La jornada, su programa, los partidos por jugar y qué más hay ese día
 *     tags: [Jornadas]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Jornada }
 *   put:
 *     summary: Cambia el día, la sede, las canchas o la duración. Sus partidos se mueven con ella
 *     tags: [Jornadas]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Jornada }
 *   delete:
 *     summary: Elimina una jornada sin partidos jugados. Los demás vuelven a quedar sin fecha
 *     tags: [Jornadas]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Eliminada }
 */
router.get('/:id', validarObjectId, con(verla));
router.put('/:id', validarObjectId, con(async (req) => {
  await editar({ jornadaId: req.params.id, body: req.body, user: req.user });
  return verla(req);
}));
router.delete('/:id', validarObjectId, con((req) => eliminar({ jornadaId: req.params.id, user: req.user })));

/**
 * @swagger
 * /api/jornadas/{id}/programa:
 *   put:
 *     summary: Guarda qué partidos se juegan, a qué hora y en qué cancha
 *     tags: [Jornadas]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Jornada }
 *       409: { description: Otra persona la cambió, o hay un partido que ya empezó }
 * /api/jornadas/{id}/arbitros:
 *   post:
 *     summary: Sortea qué equipos arbitran los partidos de la jornada
 *     tags: [Jornadas]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Cuántos partidos quedaron cubiertos }
 * /api/jornadas/{id}/persona:
 *   put:
 *     summary: En qué partidos de la jornada ocupa un puesto esta persona. Impide que se pisen
 *     tags: [Jornadas]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Jornada }
 *       409: { description: Se pisa o el puesto ya está cubierto }
 * /api/jornadas/{id}/suspender:
 *   post:
 *     summary: Suspende los partidos que faltan y avisa. Con `reanudar`, los vuelve a programar
 *     tags: [Jornadas]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Cuántos partidos cambiaron y a cuántos se avisó }
 *       409: { description: No hay partidos para cambiar }
 * /api/jornadas/{id}/avisar:
 *   post:
 *     summary: Avisa a los equipos y árbitros a los que les cambió algo
 *     tags: [Jornadas]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: A cuántos se avisó }
 */
router.put('/:id/programa', validarObjectId, con(async (req) => {
  await guardarPrograma({ jornadaId: req.params.id, partidos: req.body?.partidos, revision: req.body?.revision, user: req.user });
  return verla(req);
}));
router.post('/:id/arbitros', validarObjectId, con((req) => sortearArbitros({ jornadaId: req.params.id, rehacer: req.body?.rehacer === true, user: req.user })));
router.put('/:id/persona', validarObjectId, con(async (req) => {
  const { usuarioId, rol, partidos } = req.body ?? {};
  await asignarPersona({ jornadaId: req.params.id, usuarioId, rol, partidos, user: req.user });
  return verla(req);
}));
router.post('/:id/suspender', validarObjectId, con((req) => suspender({ jornadaId: req.params.id, reanudar: req.body?.reanudar === true, user: req.user })));
router.post('/:id/avisar', validarObjectId, con((req) => avisar({ jornadaId: req.params.id, user: req.user })));

export default router;
