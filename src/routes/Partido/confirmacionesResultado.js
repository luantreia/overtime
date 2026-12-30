import express from 'express';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import mongoose from 'mongoose';
import Competencia from '../../models/Competencia/Competencia.js';
import { hasCompetenciaPermission } from '../../services/competenciaPermissionService.js';
import { hasOrgPermission } from '../../services/orgPermissionService.js';
import { temporadasQueReciben } from '../../services/anfitrionaService.js';
import { ConfirmacionError, pendientesDeEquipo, reclamosDeCompetencias, resolver, responder } from '../../services/confirmacionResultadoService.js';

const router = express.Router();
router.use(verificarToken, cargarRolDesdeBD);

const manejar = (accion) => async (req, res) => {
  try {
    res.json(await accion(req, { uid: req.user.uid, rol: req.user.rol }));
  } catch (error) {
    if (error instanceof ConfirmacionError) return res.status(error.status).json({ message: error.message });
    console.error('[confirmaciones-resultado]', error);
    return res.status(500).json({ message: 'No pudimos completar la operación' });
  }
};
const idValido = (id, que) => {
  if (!mongoose.isValidObjectId(id)) throw new ConfirmacionError(400, `Indicá ${que}`);
  return String(id);
};

/**
 * @swagger
 * tags:
 *   name: ConfirmacionesResultado
 *   description: Confirmación de resultados por los equipos y reclamos ante la organización
 */

/**
 * @swagger
 * /api/confirmaciones-resultado:
 *   get:
 *     summary: Resultados que un equipo tiene para confirmar y sus reclamos abiertos
 *     tags: [ConfirmacionesResultado]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: equipo, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Lista de resultados }
 *       403: { description: No es responsable del equipo }
 */
router.get('/', manejar((req, quien) => pendientesDeEquipo({ equipoId: idValido(req.query.equipo, 'el equipo'), ...quien })));

/**
 * @swagger
 * /api/confirmaciones-resultado/reclamos:
 *   get:
 *     summary: Reclamos abiertos en las competencias de una organización que la persona gestiona
 *     tags: [ConfirmacionesResultado]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: organizacion, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Lista de reclamos }
 */
router.get('/reclamos', manejar(async (req, { uid, rol }) => {
  const organizacionId = idValido(req.query.organizacion, 'la organización');
  const competencias = await Competencia.find({ organizacion: organizacionId }).distinct('_id');
  const suyas = await Promise.all(competencias.map((id) => hasCompetenciaPermission({
    competenciaId: String(id), usuarioId: uid, rolGlobal: rol, permission: 'matches.approve',
  })));
  const opera = await hasOrgPermission({ organizacionId, usuarioId: uid, rolGlobal: rol, permission: 'matches.approve' });
  return reclamosDeCompetencias(competencias.filter((_, i) => suyas[i]), opera ? await temporadasQueReciben([organizacionId]) : []);
}));

/**
 * @swagger
 * /api/confirmaciones-resultado/{id}/respuesta:
 *   post:
 *     summary: Un responsable del equipo confirma o reclama el resultado del partido
 *     tags: [ConfirmacionesResultado]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Respuesta guardada }
 *       409: { description: "El resultado cambió, venció el plazo o ya se resolvió" }
 */
router.post('/:id/respuesta', validarObjectId, manejar(async (req, quien) => {
  const { respuesta, motivo, marcadorLocal, marcadorVisitante } = req.body ?? {};
  await responder({
    partidoId: req.params.id, equipoId: idValido(req.body?.equipo, 'el equipo'), respuesta, motivo, marcadorLocal, marcadorVisitante, ...quien,
  });
  return { ok: true };
}));

/**
 * @swagger
 * /api/confirmaciones-resultado/{id}/resolucion:
 *   post:
 *     summary: Quien organiza mantiene o corrige un resultado reclamado
 *     tags: [ConfirmacionesResultado]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Reclamo cerrado }
 *       409: { description: No hay un reclamo abierto }
 */
router.post('/:id/resolucion', validarObjectId, manejar(async (req, quien) => {
  const { accion, marcadorLocal, marcadorVisitante, nota } = req.body ?? {};
  const { avisoLlave } = await resolver({ partidoId: req.params.id, accion, marcadorLocal, marcadorVisitante, nota, ...quien });
  return { ok: true, ...(avisoLlave ? { avisoLlave } : {}) };
}));

export default router;
