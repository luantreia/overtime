import express from 'express';
import mongoose from 'mongoose';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { AfiliacionError } from '../../services/afiliacionService.js';
import { asignar, equiposQueGestiona, equiposSinAdmin } from '../../services/gestionEquiposService.js';

const router = express.Router();
router.use(verificarToken, cargarRolDesdeBD);

const MAXIMO = 200;
const esId = (v) => typeof v === 'string' && mongoose.isValidObjectId(v);
const manejar = (accion) => async (req, res) => {
  try {
    res.json(await accion(req));
  } catch (error) {
    if (error instanceof AfiliacionError) return res.status(error.status).json({ message: error.message });
    console.error('[gestion-equipos]', error);
    return res.status(500).json({ message: 'No pudimos completar la operación' });
  }
};
const exigirOvertime = (req) => {
  if (req.user.rol !== 'admin') throw new AfiliacionError(403, 'Sólo Overtime asigna equipos sin administrador.');
};
const organizacionDe = (valor) => {
  if (!esId(valor)) throw new AfiliacionError(400, 'Indicá la organización');
  return valor;
};

/**
 * @swagger
 * tags:
 *   name: GestionEquipos
 *   description: Equipos que administra una organización
 */

/**
 * @swagger
 * /api/gestion-equipos:
 *   get:
 *     summary: Los equipos que administra una organización
 *     tags: [GestionEquipos]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: organizacion, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Lista de equipos con la cantidad de jugadores }
 *       403: { description: Sin permiso teams.manage en la organización }
 */
router.get('/', manejar((req) => equiposQueGestiona({ organizacion: organizacionDe(req.query.organizacion), uid: req.user.uid, rol: req.user.rol })));

/**
 * @swagger
 * /api/gestion-equipos/sin-admin:
 *   get:
 *     summary: Equipos sin administrador propio (Super Admin)
 *     tags: [GestionEquipos]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: "Equipos; gestion = quién lo administra hoy, o null" }
 */
router.get('/sin-admin', manejar((req) => {
  exigirOvertime(req);
  return equiposSinAdmin();
}));

/**
 * @swagger
 * /api/gestion-equipos/asignar:
 *   post:
 *     summary: Da a una organización equipos sin administrador propio (Super Admin)
 *     tags: [GestionEquipos]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: "asignados y rechazados, con el motivo" }
 */
router.post('/asignar', manejar((req) => {
  exigirOvertime(req);
  const organizacion = organizacionDe(req.body?.organizacion);
  const equipos = Array.isArray(req.body.equipos) ? [...new Set(req.body.equipos)] : [];
  if (!equipos.length || equipos.length > MAXIMO || !equipos.every(esId)) throw new AfiliacionError(400, `Elegí entre 1 y ${MAXIMO} equipos`);
  return asignar({ organizacion, equipos, uid: req.user.uid });
}));

export default router;
