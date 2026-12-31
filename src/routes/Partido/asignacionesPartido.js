import { usuarioPorEmail } from '../../services/buscarPorEmail.js';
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
import { impedimentoDeJornada } from '../../services/impedimentosJornadaService.js';
import { choquesDeHorario, cuerpoPublico, errorDeCuerpo, guardarCuerpo } from '../../services/cuerpoArbitralService.js';
import { choquesDeEquipos, designacionesDePartidos, errorDeDesignaciones, guardarDesignaciones, sortearFase } from '../../services/designacionArbitralService.js';
import Fase from '../../models/Competencia/Fase.js';
import { PERMISOS_ANFITRIONA, anfitrionasQueOperan, operaTemporada, temporadaDePartido } from '../../services/anfitrionaService.js';
import { getAsignacionesVigentes } from '../../services/matchPermissionService.js';
import {
  MATCH_MEMBER_ROLE_VALUES,
  MATCH_PERMISSION_VALUES,
  MATCH_ROLE_PERMISSION_PRESETS,
  CUERPO_ARBITRAL,
} from '../../constants/matchPermissions.js';

const router = express.Router();

/**
 * @swagger
 * tags:
 *   name: AsignacionPartido
 *   description: Habilita planilleros, árbitros y mesa sobre partidos o fases puntuales
 */

/** Quien gestiona la competencia dueña del partido o fase, o la anfitriona de esa edición. */
async function puedeAsignar(req, { partidoId, faseId }) {
  let competenciaId = null;
  let temporadaId = null;

  if (faseId) {
    if (mongoose.isValidObjectId(faseId)) temporadaId = (await Fase.findById(faseId).select('temporada').lean())?.temporada;
    competenciaId = await getCompetenciaIdFromFase(faseId);
  } else if (partidoId && mongoose.Types.ObjectId.isValid(partidoId)) {
    const partido = await Partido.findById(partidoId).select('competencia temporada fase').lean();
    if (!partido) return { ok: false, motivo: 'Partido no encontrado', status: 404 };
    temporadaId = await temporadaDePartido(partido);
    competenciaId = partido.competencia
      ? String(partido.competencia)
      : await getCompetenciaIdFromFase(partido.fase);
  }

  if (!competenciaId) {
    return { ok: false, motivo: 'El partido no pertenece a ninguna competencia', status: 400 };
  }

  const gestiona = await hasCompetenciaPermission({
    competenciaId,
    usuarioId: req.user?.uid,
    rolGlobal: req.user?.rol,
    permission: 'matches.approve',
  });
  const ok = gestiona || await operaTemporada({ temporadaId, usuarioId: req.user?.uid });
  // Nadie reparte lo que no tiene: la anfitriona no puede dar (ni darse) permisos de la dueña.
  const pedidos = req.body?.permisos;
  if (ok && !gestiona && pedidos !== undefined && !(Array.isArray(pedidos) && pedidos.every((p) => PERMISOS_ANFITRIONA.includes(p)))) {
    return { ok: false, motivo: 'La anfitriona no puede dar ese permiso', status: 403 };
  }

  return ok ? { ok: true, competenciaId, temporadaId } : { ok: false, motivo: 'No tenés permisos sobre esta competencia', status: 403 };
}

/**
 * Sólo el admin suma gente: quien organiza una competencia reparte los partidos entre el staff ya
 * cargado en la organización, pero no trae a alguien de afuera. En una edición con anfitriona vale
 * también el staff de ella, y su admin suma como el de la dueña.
 */
async function puedeTraerGente({ competenciaId, temporadaId }, { uid, rol }) {
  if (await puedeSumarGenteACompetencia({ competenciaId, usuarioId: uid, rolGlobal: rol })) return true;
  for (const organizacionId of await anfitrionasQueOperan(temporadaId)) {
    if (await esAdminDeOrganizacion({ organizacionId, usuarioId: uid })) return true;
  }
  return false;
}

const esMiembro = async (organizacionId, usuarioId) => (await esAdminDeOrganizacion({ organizacionId, usuarioId: String(usuarioId) }))
  || (await getMiembroByUsuarioYOrganizacion(usuarioId, organizacionId))?.estado === 'activo';

async function esDelStaff({ competenciaId, temporadaId }, usuarioId) {
  const competencia = await Competencia.findById(competenciaId).select('organizacion creadoPor administradores').lean();
  if (!competencia?.organizacion) return false;
  if ([competencia.creadoPor, ...(competencia.administradores || [])].some((a) => String(a) === String(usuarioId))) return true;
  for (const organizacionId of [String(competencia.organizacion), ...await anfitrionasQueOperan(temporadaId)]) {
    if (await esMiembro(organizacionId, usuarioId)) return true;
  }
  return false;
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
      const usuario = await usuarioPorEmail(email);
      if (!usuario) return res.status(404).json({ error: 'No hay ningún usuario con ese email' });
      destinatarioId = String(usuario._id);
    }
    if (!destinatarioId) return res.status(400).json({ error: 'Indicá usuarioId o email' });

    if (!(await puedeTraerGente(permiso, req.user)) && !(await esDelStaff(permiso, destinatarioId))) {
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

    if (partido && CUERPO_ARBITRAL[rol]) {
      const impedimento = await impedimentoDeJornada({ partidos: [partido], personas: [String(destinatarioId)] });
      if (impedimento) return res.status(409).json({ error: impedimento });
    }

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
    // `equipos` (los designados y qué pone cada uno) es opcional: sin él quedan los que había.
    const { partidos: ids, puestos, equipos } = req.body ?? {};
    if (!Array.isArray(ids) || !ids.length || ids.length > 60 || !ids.every((id) => mongoose.isValidObjectId(id))) {
      return res.status(400).json({ error: 'Indicá los partidos' });
    }
    const invalido = errorDeCuerpo(puestos);
    if (invalido) return res.status(400).json({ error: invalido });

    // Todo se valida antes de escribir: o se guarda en todos los partidos o en ninguno.
    const partidos = await Partido.find({ _id: { $in: ids } }).select('nombrePartido fecha fechaConfirmada estado competencia fase actividad sede ubicacion categoria equipoLocal equipoVisitante').lean();
    if (partidos.length !== new Set(ids.map(String)).size) return res.status(404).json({ error: 'Alguno de los partidos ya no existe' });
    const ambitos = new Map();
    for (const p of partidos) {
      const permiso = await puedeAsignar(req, { partidoId: String(p._id) });
      if (!permiso.ok) return res.status(permiso.status).json({ error: permiso.motivo });
      ambitos.set(`${permiso.competenciaId}:${permiso.temporadaId}`, permiso);
    }
    const personas = [...new Set(puestos.map((p) => String(p.usuarioId)))];
    if (await Usuario.countDocuments({ _id: { $in: personas } }) !== personas.length) {
      return res.status(400).json({ error: 'Alguna de las personas no tiene cuenta' });
    }
    for (const ambito of ambitos.values()) {
      if (await puedeTraerGente(ambito, req.user)) continue;
      for (const persona of personas) {
        if (!(await esDelStaff(ambito, persona))) {
          return res.status(403).json({ error: 'Hay alguien que no está en el staff de la organización. Pedile a quien la administra que lo sume.' });
        }
      }
    }

    for (const partido of partidos) {
      const error = await errorDeDesignaciones({ partido, puestos, equipos });
      if (error) return res.status(400).json({ error });
    }

    const impedimento = await impedimentoDeJornada({ partidos: ids, personas });
    if (impedimento) return res.status(409).json({ error: impedimento });

    if (equipos !== undefined) for (const partido of partidos) await guardarDesignaciones({ partido, equipos, uid: req.user.uid });
    await guardarCuerpo({ partidos, puestos, uid: req.user.uid });
    const deEquipos = (await choquesDeEquipos(partidos)).map((c) => c.texto);
    return res.json({ ok: true, avisos: [...await choquesDeHorario(partidos), ...new Set(deEquipos)] });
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

/**
 * @swagger
 * /api/asignaciones-partido/designaciones/{id}:
 *   get:
 *     summary: Equipos designados para arbitrar un partido
 *     tags: [AsignacionPartido]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Equipo y qué puestos pone cada uno }
 */
router.get('/designaciones/:id', validarObjectId, verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const permiso = await puedeAsignar(req, { partidoId: req.params.id });
    if (!permiso.ok) return res.status(permiso.status).json({ error: permiso.motivo });
    return res.json(await designacionesDePartidos([req.params.id]));
  } catch (error) {
    console.error('Error al listar designaciones:', error);
    return res.status(500).json({ error: 'No pudimos cargar los equipos designados' });
  }
});

/**
 * @swagger
 * /api/asignaciones-partido/designaciones/sorteo:
 *   post:
 *     summary: Sortea qué equipos arbitran los partidos de una fase, según su reglamento
 *     tags: [AsignacionPartido]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200: { description: Cuántos partidos quedaron cubiertos y cuántos no }
 *       400: { description: La fase no tiene la regla definida }
 */
router.post('/designaciones/sorteo', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const { fase, rehacer } = req.body ?? {};
    const permiso = await puedeAsignar(req, { faseId: String(fase ?? '') });
    if (!permiso.ok) return res.status(permiso.status).json({ error: permiso.motivo });
    return res.json(await sortearFase({ faseId: String(fase), uid: req.user.uid, rehacer: rehacer === true }));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error('Error al sortear equipos árbitros:', error);
    return res.status(500).json({ error: 'No pudimos hacer el sorteo' });
  }
});

export default router;
