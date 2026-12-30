import express from 'express';
import mongoose from 'mongoose';
import AsignacionPartido from '../../models/Partido/AsignacionPartido.js';
import Partido from '../../models/Partido/Partido.js';
import Usuario from '../../models/Usuario.js';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import Competencia from '../../models/Competencia/Competencia.js';
import { hasCompetenciaPermission, getCompetenciaIdFromFase, puedeSumarGenteACompetencia } from '../../services/competenciaPermissionService.js';
import { esAdminDeOrganizacion, getMiembroByUsuarioYOrganizacion } from '../../services/orgPermissionService.js';
import { choquesDeHorario, cuerpoPublico, errorDeCuerpo, guardarCuerpo } from '../../services/cuerpoArbitralService.js';
import { getAsignacionesVigentes } from '../../services/matchPermissionService.js';
import {
  MATCH_MEMBER_ROLE_VALUES,
  MATCH_PERMISSION_VALUES,
  MATCH_ROLE_PERMISSION_PRESETS,
} from '../../constants/matchPermissions.js';

const router = express.Router();

/**
 * @swagger
 * tags:
 *   name: AsignacionPartido
 *   description: Habilita planilleros, árbitros y mesa sobre partidos o fases puntuales
 */

/** Solo quien gestiona la competencia dueña del partido/fase puede repartir estas asignaciones. */
async function puedeAsignar(req, { partidoId, faseId }) {
  let competenciaId = null;

  if (faseId) {
    competenciaId = await getCompetenciaIdFromFase(faseId);
  } else if (partidoId && mongoose.Types.ObjectId.isValid(partidoId)) {
    const partido = await Partido.findById(partidoId).select('competencia fase').lean();
    if (!partido) return { ok: false, motivo: 'Partido no encontrado', status: 404 };
    competenciaId = partido.competencia
      ? String(partido.competencia)
      : await getCompetenciaIdFromFase(partido.fase);
  }

  if (!competenciaId) {
    return { ok: false, motivo: 'El partido no pertenece a ninguna competencia', status: 400 };
  }

  const ok = await hasCompetenciaPermission({
    competenciaId,
    usuarioId: req.user?.uid,
    rolGlobal: req.user?.rol,
    permission: 'matches.approve',
  });

  return ok ? { ok: true, competenciaId } : { ok: false, motivo: 'No tenés permisos sobre esta competencia', status: 403 };
}

/**
 * Sólo el admin suma gente: quien organiza una competencia reparte los partidos entre el staff ya
 * cargado en la organización, pero no trae a alguien de afuera.
 */
async function esDelStaff(competenciaId, usuarioId) {
  const competencia = await Competencia.findById(competenciaId).select('organizacion creadoPor administradores').lean();
  if (!competencia?.organizacion) return false;
  if ([competencia.creadoPor, ...(competencia.administradores || [])].some((a) => String(a) === String(usuarioId))) return true;
  const organizacionId = String(competencia.organizacion);
  if (await esAdminDeOrganizacion({ organizacionId, usuarioId: String(usuarioId) })) return true;
  return (await getMiembroByUsuarioYOrganizacion(usuarioId, organizacionId))?.estado === 'activo';
}

/**
 * @swagger
 * /api/asignaciones-partido/roles:
 *   get:
 *     summary: Roles disponibles y qué permisos trae cada uno
 *     tags: [AsignacionPartido]
 */
router.get('/roles', (req, res) => {
  res.json({
    roles: MATCH_MEMBER_ROLE_VALUES,
    permisos: MATCH_PERMISSION_VALUES,
    presets: MATCH_ROLE_PERMISSION_PRESETS,
  });
});

/**
 * @swagger
 * /api/asignaciones-partido/mias:
 *   get:
 *     summary: Asignaciones vigentes del usuario autenticado
 *     tags: [AsignacionPartido]
 *     security:
 *       - bearerAuth: []
 */
router.get('/mias', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const asignaciones = await getAsignacionesVigentes(req.user.uid);
    res.json(asignaciones);
  } catch (error) {
    console.error('Error al listar asignaciones propias:', error);
    res.status(500).json({ error: 'Error al obtener tus asignaciones' });
  }
});

/**
 * @swagger
 * /api/asignaciones-partido:
 *   get:
 *     summary: Lista asignaciones por partido o por fase
 *     tags: [AsignacionPartido]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: partido
 *         schema: { type: string, format: ObjectId }
 *       - in: query
 *         name: fase
 *         schema: { type: string, format: ObjectId }
 */
router.get('/', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const { partido, fase } = req.query;
    if (!partido && !fase) {
      return res.status(400).json({ error: 'Indicá partido o fase' });
    }

    const permiso = await puedeAsignar(req, { partidoId: partido, faseId: fase });
    if (!permiso.ok) return res.status(permiso.status).json({ error: permiso.motivo });

    const filtro = {};
    if (partido) filtro.partido = partido;
    if (fase) filtro.fase = fase;

    // Sin poblar, la UI muestra el id crudo del usuario, que no le sirve a nadie.
    const asignaciones = await AsignacionPartido.find(filtro)
      .populate('usuarioId', 'nombre email')
      .sort({ createdAt: -1 })
      .lean();
    res.json(asignaciones);
  } catch (error) {
    console.error('Error al listar asignaciones:', error);
    res.status(500).json({ error: 'Error al obtener asignaciones' });
  }
});

/**
 * @swagger
 * /api/asignaciones-partido:
 *   post:
 *     summary: Asigna a alguien como planillero/árbitro/mesa en un partido o en una fase
 *     tags: [AsignacionPartido]
 *     security:
 *       - bearerAuth: []
 */
router.post('/', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const { usuarioId, email, partido, fase, rol, permisos, desde, hasta, notas } = req.body;

    if (!partido && !fase) return res.status(400).json({ error: 'Indicá partido o fase' });
    if (partido && fase) return res.status(400).json({ error: 'Indicá partido o fase, no ambos' });
    if (!rol) return res.status(400).json({ error: 'El rol es obligatorio' });

    const permiso = await puedeAsignar(req, { partidoId: partido, faseId: fase });
    if (!permiso.ok) return res.status(permiso.status).json({ error: permiso.motivo });

    // Se puede asignar por id de usuario o por email, que es lo práctico en la cancha.
    let destinatarioId = usuarioId;
    if (!destinatarioId && email) {
      const usuario = await Usuario.findOne({ email });
      if (!usuario) return res.status(404).json({ error: 'No hay ningún usuario con ese email' });
      destinatarioId = String(usuario._id);
    }
    if (!destinatarioId) return res.status(400).json({ error: 'Indicá usuarioId o email' });

    const puedeTraerGente = await puedeSumarGenteACompetencia({
      competenciaId: permiso.competenciaId, usuarioId: req.user.uid, rolGlobal: req.user.rol,
    });
    if (!puedeTraerGente && !(await esDelStaff(permiso.competenciaId, destinatarioId))) {
      return res.status(403).json({ error: 'Esa persona no está en el staff de la organización. Pedile a quien la administra que la sume.' });
    }

    // La misma persona puede cumplir dos funciones en un partido, pero no dos veces la misma.
    const yaExiste = await AsignacionPartido.findOne({
      usuarioId: destinatarioId,
      rol,
      estado: 'activa',
      ...(partido ? { partido } : { fase }),
    });
    if (yaExiste) return res.status(400).json({ error: 'Esa persona ya tiene ese rol acá' });

    const asignacion = new AsignacionPartido({
      usuarioId: destinatarioId,
      partido: partido || undefined,
      fase: fase || undefined,
      rol,
      permisos: permisos || [],
      desde: desde || undefined,
      hasta: hasta || undefined,
      notas,
      creadoPor: req.user.uid,
    });

    const guardada = await asignacion.save();
    await guardada.populate('usuarioId', 'nombre email');
    res.status(201).json(guardada);
  } catch (error) {
    console.error('Error al crear asignación:', error);
    res.status(400).json({ error: error.message || 'Error al crear la asignación' });
  }
});

/**
 * @swagger
 * /api/asignaciones-partido/publico/{id}:
 *   get:
 *     summary: Cuerpo arbitral de un partido (puesto y nombre). No requiere sesión.
 *     tags: [AsignacionPartido]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Lista de puestos }
 */
router.get('/publico/:id', validarObjectId, async (req, res) => {
  try {
    res.json(await cuerpoPublico(req.params.id));
  } catch (error) {
    console.error('Error al obtener el cuerpo arbitral:', error);
    res.status(500).json({ error: 'Error al obtener el cuerpo arbitral' });
  }
});

/**
 * @swagger
 * /api/asignaciones-partido/cuerpo:
 *   put:
 *     summary: Deja el cuerpo arbitral de uno o varios partidos tal como se envía
 *     tags: [AsignacionPartido]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200: { description: "Guardado. `avisos` trae a quienes tienen dos partidos a la misma hora" }
 *       403: { description: Sin permisos sobre algún partido, o alguien no es del staff }
 */
router.put('/cuerpo', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const { partidos: ids, puestos } = req.body ?? {};
    if (!Array.isArray(ids) || !ids.length || ids.length > 60 || !ids.every((id) => mongoose.isValidObjectId(id))) {
      return res.status(400).json({ error: 'Indicá los partidos' });
    }
    const invalido = errorDeCuerpo(puestos);
    if (invalido) return res.status(400).json({ error: invalido });

    // Todo se valida antes de escribir: o se guarda en todos los partidos o en ninguno.
    const partidos = await Partido.find({ _id: { $in: ids } }).select('nombrePartido fecha fechaConfirmada estado competencia fase').lean();
    if (partidos.length !== new Set(ids.map(String)).size) return res.status(404).json({ error: 'Alguno de los partidos ya no existe' });
    const competencias = new Set();
    for (const p of partidos) {
      const permiso = await puedeAsignar(req, { partidoId: String(p._id) });
      if (!permiso.ok) return res.status(permiso.status).json({ error: permiso.motivo });
      competencias.add(permiso.competenciaId);
    }
    const personas = [...new Set(puestos.map((p) => String(p.usuarioId)))];
    if (await Usuario.countDocuments({ _id: { $in: personas } }) !== personas.length) {
      return res.status(400).json({ error: 'Alguna de las personas no tiene cuenta' });
    }
    for (const competenciaId of competencias) {
      if (await puedeSumarGenteACompetencia({ competenciaId, usuarioId: req.user.uid, rolGlobal: req.user.rol })) continue;
      for (const persona of personas) {
        if (!(await esDelStaff(competenciaId, persona))) {
          return res.status(403).json({ error: 'Hay alguien que no está en el staff de la organización. Pedile a quien la administra que lo sume.' });
        }
      }
    }

    await guardarCuerpo({ partidos, puestos, uid: req.user.uid });
    return res.json({ ok: true, avisos: await choquesDeHorario(partidos) });
  } catch (error) {
    console.error('Error al guardar el cuerpo arbitral:', error);
    return res.status(500).json({ error: 'No pudimos guardar el cuerpo arbitral' });
  }
});

/**
 * @swagger
 * /api/asignaciones-partido/{id}:
 *   put:
 *     summary: Edita una asignación (rol, permisos, ventana de validez, estado)
 *     tags: [AsignacionPartido]
 *     security:
 *       - bearerAuth: []
 */
router.put('/:id', validarObjectId, verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const asignacion = await AsignacionPartido.findById(req.params.id);
    if (!asignacion) return res.status(404).json({ error: 'Asignación no encontrada' });

    const permiso = await puedeAsignar(req, {
      partidoId: asignacion.partido ? String(asignacion.partido) : null,
      faseId: asignacion.fase ? String(asignacion.fase) : null,
    });
    if (!permiso.ok) return res.status(permiso.status).json({ error: permiso.motivo });

    const { rol, permisos, estado, desde, hasta, notas } = req.body;
    if (rol !== undefined) asignacion.rol = rol;
    if (permisos !== undefined) asignacion.permisos = permisos;
    if (estado !== undefined) asignacion.estado = estado;
    if (desde !== undefined) asignacion.desde = desde;
    if (hasta !== undefined) asignacion.hasta = hasta;
    if (notas !== undefined) asignacion.notas = notas;
    asignacion.actualizadoPor = req.user.uid;

    const actualizada = await asignacion.save();
    res.json(actualizada);
  } catch (error) {
    console.error('Error al actualizar asignación:', error);
    res.status(400).json({ error: error.message || 'Error al actualizar la asignación' });
  }
});

/**
 * @swagger
 * /api/asignaciones-partido/{id}:
 *   delete:
 *     summary: Revoca una asignación
 *     tags: [AsignacionPartido]
 *     security:
 *       - bearerAuth: []
 */
router.delete('/:id', validarObjectId, verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const asignacion = await AsignacionPartido.findById(req.params.id);
    if (!asignacion) return res.status(404).json({ error: 'Asignación no encontrada' });

    const permiso = await puedeAsignar(req, {
      partidoId: asignacion.partido ? String(asignacion.partido) : null,
      faseId: asignacion.fase ? String(asignacion.fase) : null,
    });
    if (!permiso.ok) return res.status(permiso.status).json({ error: permiso.motivo });

    await asignacion.deleteOne();
    res.json({ mensaje: 'Asignación revocada' });
  } catch (error) {
    console.error('Error al revocar asignación:', error);
    res.status(500).json({ error: 'Error al revocar la asignación' });
  }
});

export default router;
