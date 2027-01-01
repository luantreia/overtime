import express from 'express';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import { asignarCategoria, detalleCertamen, editarCertamen } from '../../services/certamenService.js';
import { altaLod } from '../../services/lodService.js';
import { crearAltaEdicion, datosParaEdicion } from '../../services/altaGuiadaService.js';

const router = express.Router();

const manejar = (fn, status = 200) => async (req, res) => {
  try {
    res.status(status).json(await fn(req));
  } catch (error) {
    if (!error.status) console.error('Error en certámenes:', error);
    res.status(error.status ?? 500).json({
      message: error.status ? error.message : 'No se pudo completar. No se guardó nada: probá de nuevo.',
      codigo: error.codigo,
    });
  }
};
const conSesion = [verificarToken, cargarRolDesdeBD];

/**
 * @swagger
 * tags:
 *   name: Certamenes
 *   description: Lo que engloba a varias competencias (categorías) y a sus ediciones
 */

/**
 * @swagger
 * /api/certamenes/alta-guiada:
 *   post:
 *     summary: Abre una edición con todas sus categorías, de una vez (todo o nada)
 *     tags: [Certamenes]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Edición creada }
 *       400: { description: Falta un dato o no es válido }
 *       403: { description: Sin permiso }
 *       409: { description: Ya existe }
 */
router.post('/alta-guiada', conSesion, manejar(
  (req) => crearAltaEdicion({ body: req.body, usuarioId: req.user.uid, rolGlobal: req.user.rol }), 201));

/**
 * @swagger
 * /api/certamenes/lod:
 *   post:
 *     summary: Crea una LoD (con ranking de jugadores) o le suma modalidades. Todo o nada
 *     description: "Body { categorias: [{ modalidad, categoria }] } y uno de: certamenId, competenciaId (una que va sola) u organizacion y nombre"
 *     tags: [Certamenes]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Creada }
 *       400: { description: Falta un dato o no es una LoD }
 *       403: { description: Sin permiso }
 *       409: { description: Ya existe }
 */
router.post('/lod', conSesion, manejar((req) => altaLod({ body: req.body, usuario: req.user }), 201));

/**
 * @swagger
 * /api/certamenes/de/{id}:
 *   put:
 *     summary: Dice de qué certamen es una competencia. Body { certamen } (null = ninguno) o { nombre } para uno nuevo
 *     tags: [Certamenes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Guardado }
 *       409: { description: Ese certamen ya tiene esa categoría }
 */
router.put('/de/:id', validarObjectId, conSesion, manejar((req) => asignarCategoria({
  competenciaId: req.params.id, certamen: req.body?.certamen, nombre: req.body?.nombre, usuario: req.user,
})));

/**
 * @swagger
 * /api/certamenes/{id}:
 *   get:
 *     summary: El certamen con sus categorías y ediciones (público)
 *     tags: [Certamenes]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Certamen }
 *       404: { description: No existe }
 *   put:
 *     summary: Cambia el nombre o la descripción
 *     tags: [Certamenes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Guardado }
 */
router.get('/:id', validarObjectId, manejar((req) => detalleCertamen(req.params.id)));
router.put('/:id', validarObjectId, conSesion, manejar(async (req) => {
  const { _id, nombre, descripcion } = await editarCertamen(req.params.id, req.body, req.user);
  return { _id, nombre, descripcion };
}));

/**
 * @swagger
 * /api/certamenes/{id}/alta-guiada:
 *   get:
 *     summary: Lo que hace falta para armar la próxima edición, por categoría
 *     tags: [Certamenes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Categorías que la persona puede armar }
 *       403: { description: Sin permiso }
 */
router.get('/:id/alta-guiada', validarObjectId, conSesion, manejar(
  (req) => datosParaEdicion({ certamenId: req.params.id, usuarioId: req.user.uid, rolGlobal: req.user.rol })));

export default router;
