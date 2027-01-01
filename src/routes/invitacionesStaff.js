import express from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import InvitacionStaff from '../models/InvitacionStaff.js';
import Competencia from '../models/Competencia/Competencia.js';
import Usuario from '../models/Usuario.js';
import { TIPOS_STAFF, esAdminDeStaff, idsValidos, puedeBuscarleAdmin, sumarAlStaff } from '../services/staffService.js';
import { avisarTraspaso } from '../services/gestionEquiposService.js';

/**
 * Invitaciones por link al staff de un equipo o una organización. Sólo las crea, ve y anula el
 * admin. Quien abre el link ve a qué lo invitan sin sesión, y acepta con su cuenta.
 */
const router = express.Router();
const DIAS_VALIDEZ = 7;
const hashear = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const conErrores = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error.status) return void res.status(error.status).json({ message: error.message });
    console.error('[invitaciones-staff]', error);
    res.status(500).json({ message: 'No se pudo completar. Probá de nuevo.' });
  }
};
const fallar = (status, message) => { throw Object.assign(new Error(message), { status }); };

/** `paraAdmin`: la invitación es para administrar; también la maneja la organización que le busca admin al equipo. */
async function exigirAdmin(req, tipo, entidadId, paraAdmin = false) {
  if (!Object.hasOwn(TIPOS_STAFF, String(tipo)) || !mongoose.Types.ObjectId.isValid(String(entidadId || ''))) {
    fallar(400, 'Indicá el equipo o la organización');
  }
  if (await esAdminDeStaff(tipo, entidadId, req.user)) return true;
  if (paraAdmin && await puedeBuscarleAdmin(tipo, entidadId, req.user)) return false;
  return fallar(403, 'Sólo quien administra puede sumar gente');
}

/** La invitación si todavía sirve. Deja de servir si quien la mandó ya no administra. */
async function vigente(token) {
  const invitacion = await InvitacionStaff.findOne({ tokenHash: hashear(token) });
  if (!invitacion) fallar(404, 'No encontramos esta invitación. Pedí un link nuevo.');
  if (invitacion.usedAt) fallar(410, 'Esta invitación ya se usó. Pedí un link nuevo.');
  if (invitacion.expiresAt < new Date()) fallar(410, 'Esta invitación venció. Pedí un link nuevo.');
  const entidad = await TIPOS_STAFF[invitacion.tipo].Entidad.findById(invitacion.entidad).select('nombre').lean();
  const autor = await Usuario.findById(invitacion.creadoPor).select('rol').lean();
  const quien = { uid: invitacion.creadoPor, rol: autor?.rol };
  const sigueSiendoAdmin = entidad && autor
    && (await esAdminDeStaff(invitacion.tipo, invitacion.entidad, quien)
      || (invitacion.admin && await puedeBuscarleAdmin(invitacion.tipo, invitacion.entidad, quien)));
  if (!sigueSiendoAdmin) fallar(410, 'Esta invitación ya no es válida. Pedí un link nuevo.');
  return { invitacion, entidad };
}

/**
 * @swagger
 * tags:
 *   name: InvitacionesStaff
 *   description: Links para sumarse al staff de un equipo u organización
 */

/**
 * @swagger
 * /api/invitaciones-staff:
 *   post:
 *     summary: Crea un link de invitación (un uso, 7 días). Sólo quien administra la entidad.
 *     description: "Body: { tipo: equipo|organizacion, entidad, admin? | roles[], competencias?[], nota? } → { token, expiresAt }"
 *     tags: [InvitacionesStaff]
 *     security: [{ bearerAuth: [] }]
 */
router.post('/', verificarToken, cargarRolDesdeBD, conErrores(async (req, res) => {
  const { tipo, entidad, nota } = req.body || {};
  const admin = req.body?.admin === true;
  await exigirAdmin(req, tipo, entidad, admin);
  const roles = admin ? [] : [...new Set(Array.isArray(req.body.roles) ? req.body.roles : [])];
  if (!admin && !roles.length) fallar(400, 'Elegí al menos un rol');
  if (roles.some((r) => !TIPOS_STAFF[tipo].roles.includes(r))) fallar(400, 'Ese rol no existe');

  let competencias = [];
  if (roles.includes('organizador')) {
    competencias = idsValidos(req.body.competencias);
    if (!competencias.length) fallar(400, 'Elegí qué competencias va a organizar');
    const propias = await Competencia.countDocuments({ _id: { $in: competencias }, organizacion: entidad });
    if (propias !== competencias.length) fallar(400, 'Esa competencia no es de la organización');
  }

  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + DIAS_VALIDEZ * 24 * 60 * 60 * 1000);
  const creada = await InvitacionStaff.create({
    tipo, entidad, admin, roles, competencias, nota: typeof nota === 'string' ? nota.slice(0, 80) : '',
    tokenHash: hashear(token), creadoPor: req.user.uid, expiresAt,
  });
  res.status(201).json({ _id: creada._id, token, expiresAt });
}));

/**
 * @swagger
 * /api/invitaciones-staff:
 *   get:
 *     summary: Invitaciones sin usar de un equipo u organización (?tipo&entidad). Sólo quien administra.
 *     tags: [InvitacionesStaff]
 *     security: [{ bearerAuth: [] }]
 */
router.get('/', verificarToken, cargarRolDesdeBD, conErrores(async (req, res) => {
  const { tipo, entidad } = req.query;
  const veTodas = await exigirAdmin(req, tipo, entidad, true);
  res.json(await InvitacionStaff.find({ tipo: String(tipo), entidad: String(entidad), ...(veTodas ? {} : { admin: true }), usedAt: null, expiresAt: { $gt: new Date() } })
    .select('admin roles competencias nota expiresAt createdAt')
    .populate('competencias', 'nombre')
    .sort({ createdAt: -1 })
    .lean());
}));

/**
 * @swagger
 * /api/invitaciones-staff/{id}:
 *   delete:
 *     summary: Anula una invitación sin usar. Sólo quien administra.
 *     tags: [InvitacionesStaff]
 *     security: [{ bearerAuth: [] }]
 */
router.delete('/:id', verificarToken, cargarRolDesdeBD, conErrores(async (req, res) => {
  const invitacion = mongoose.Types.ObjectId.isValid(req.params.id) ? await InvitacionStaff.findById(req.params.id) : null;
  if (!invitacion) fallar(404, 'Invitación no encontrada');
  await exigirAdmin(req, invitacion.tipo, invitacion.entidad, invitacion.admin);
  await InvitacionStaff.deleteOne({ _id: invitacion._id, usedAt: null });
  res.json({ message: 'Invitación anulada' });
}));

/**
 * @swagger
 * /api/invitaciones-staff/link/{token}:
 *   get:
 *     summary: A qué invita este link (público, no lo gasta)
 *     tags: [InvitacionesStaff]
 */
router.get('/link/:token', conErrores(async (req, res) => {
  const { invitacion, entidad } = await vigente(req.params.token);
  await invitacion.populate('competencias', 'nombre');
  res.json({
    tipo: invitacion.tipo,
    entidad,
    admin: invitacion.admin,
    roles: invitacion.roles,
    competencias: invitacion.competencias.map((c) => c.nombre),
    expiresAt: invitacion.expiresAt,
  });
}));

/**
 * @swagger
 * /api/invitaciones-staff/link/{token}/aceptar:
 *   post:
 *     summary: Suma a quien tiene la sesión abierta con los roles del link
 *     tags: [InvitacionesStaff]
 *     security: [{ bearerAuth: [] }]
 */
router.post('/link/:token/aceptar', verificarToken, cargarRolDesdeBD, conErrores(async (req, res) => {
  const { invitacion, entidad } = await vigente(req.params.token);
  const usuarioId = req.user.uid;
  // El admin que abre su propio link no lo gasta (el rol global no cuenta: puede querer sumarse).
  if (await esAdminDeStaff(invitacion.tipo, invitacion.entidad, { uid: usuarioId })) {
    fallar(409, `Ya administrás ${entidad.nombre}: esta invitación es para otra persona.`);
  }

  let traspaso = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const tomada = await InvitacionStaff.findOneAndUpdate(
        { _id: invitacion._id, usedAt: null },
        { $set: { usedAt: new Date(), usadoPor: usuarioId } },
        { session },
      );
      if (!tomada) fallar(410, 'Esta invitación ya se usó. Pedí un link nuevo.');
      traspaso = await sumarAlStaff({
        tipo: invitacion.tipo,
        entidadId: invitacion.entidad,
        usuarioId,
        admin: invitacion.admin,
        roles: [...invitacion.roles],
        competencias: invitacion.competencias,
        creadoPor: invitacion.creadoPor,
        session,
      });
    });
  } finally {
    await session.endSession();
  }
  avisarTraspaso(traspaso);
  res.json({ tipo: invitacion.tipo, entidad, admin: invitacion.admin, roles: invitacion.roles });
}));

export default router;
