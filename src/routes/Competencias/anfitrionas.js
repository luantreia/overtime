import express from 'express';
import mongoose from 'mongoose';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import {
  AnfitrionaError, nombrar, paraLaAnfitriona, paraLaDuenia, publicasDeTemporada, responder, terminar,
} from '../../services/anfitrionaService.js';

const router = express.Router();

const manejar = (accion, status = 200) => async (req, res) => {
  try {
    res.status(status).json(await accion(req, { uid: req.user?.uid, rol: req.user?.rol }));
  } catch (error) {
    if (error instanceof AnfitrionaError) return res.status(error.status).json({ message: error.message });
    console.error('[anfitrionas]', error);
    return res.status(500).json({ message: 'No pudimos completar la operación' });
  }
};
const idDe = (valor, que) => {
  if (typeof valor !== 'string' || !mongoose.isValidObjectId(valor)) throw new AnfitrionaError(400, `Indicá ${que}`);
  return valor;
};
const resumen = (a) => ({ _id: a._id, estado: a.estado });

/**
 * @swagger
 * tags:
 *   name: Anfitrionas
 *   description: Organizaciones que reciben una edición de otra
 */

/**
 * @swagger
 * /api/anfitrionas:
 *   get:
 *     summary: Quién recibe la edición a la que pertenece una temporada (público)
 *     tags: [Anfitrionas]
 *     parameters:
 *       - { in: query, name: temporada, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Organizaciones anfitrionas }
 */
router.get('/', manejar((req) => publicasDeTemporada(idDe(req.query.temporada, 'la temporada'))));

router.use(verificarToken, cargarRolDesdeBD);

/**
 * @swagger
 * /api/anfitrionas/nombradas:
 *   get:
 *     summary: Para la dueña. A quién nombró en esa edición y a quién puede nombrar
 *     tags: [Anfitrionas]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: temporada, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: "edicion, nombradas y opciones" }
 *       403: { description: No administra la organización }
 */
router.get('/nombradas', manejar((req, quien) => paraLaDuenia({ temporadaId: idDe(req.query.temporada, 'la temporada'), ...quien })));

/**
 * @swagger
 * /api/anfitrionas/recibidas:
 *   get:
 *     summary: Para la anfitriona. Lo que le proponen y las ediciones que recibe
 *     tags: [Anfitrionas]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: organizacion, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: "pedidos y ediciones" }
 */
router.get('/recibidas', manejar((req, quien) => paraLaAnfitriona({ organizacionId: idDe(req.query.organizacion, 'la organización'), ...quien })));

/**
 * @swagger
 * /api/anfitrionas:
 *   post:
 *     summary: Nombra a una organización afiliada anfitriona de la edición. Body { temporada, organizacion }
 *     tags: [Anfitrionas]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Queda pendiente hasta que acepte }
 *       409: { description: Ya está nombrada }
 */
router.post('/', manejar((req, quien) => nombrar({
  temporadaId: idDe(req.body?.temporada, 'la temporada'), anfitriona: idDe(req.body?.organizacion, 'la organización'), ...quien,
}).then(resumen), 201));

/**
 * @swagger
 * /api/anfitrionas/{id}/respuesta:
 *   post:
 *     summary: La anfitriona acepta o rechaza. Body { acepta }
 *     tags: [Anfitrionas]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Respondido }
 */
router.post('/:id/respuesta', validarObjectId, manejar((req, quien) => {
  if (typeof req.body?.acepta !== 'boolean') throw new AnfitrionaError(400, 'Indicá si aceptás o no');
  return responder({ id: req.params.id, acepta: req.body.acepta, ...quien }).then(resumen);
}));

/**
 * @swagger
 * /api/anfitrionas/{id}/fin:
 *   post:
 *     summary: La dueña la saca o retira el pedido, o la anfitriona se baja
 *     tags: [Anfitrionas]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Terminada }
 */
router.post('/:id/fin', validarObjectId, manejar((req, quien) => terminar({ id: req.params.id, ...quien }).then(resumen)));

export default router;
