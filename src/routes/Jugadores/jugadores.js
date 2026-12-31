import { emailEnUso, usuarioPorEmail } from '../../services/buscarPorEmail.js';
import express from 'express';
import { regexPorPalabra } from '../../utils/escapeRegex.js';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import Jugador from '../../models/Jugador/Jugador.js';
import InvitacionJugador from '../../models/Jugador/InvitacionJugador.js';
import JugadorEquipo from '../../models/Jugador/JugadorEquipo.js';
import JugadorCompetencia from '../../models/Jugador/JugadorCompetencia.js';
import PlayerRating from '../../models/Jugador/PlayerRating.js';
import RatingPeriodo from '../../models/Jugador/RatingPeriodo.js';
import { temporadasPrevias } from '../../services/temporadasPrevias.js';
import { temporadaDePeriodo } from '../../utils/periodoRanked.js';
import EquipoCompetencia from '../../models/Equipo/EquipoCompetencia.js';
import MatchPlayer from '../../models/Partido/MatchPlayer.js';
import JugadorPartido from '../../models/Jugador/JugadorPartido.js';
import JugadorTemporada from '../../models/Jugador/JugadorTemporada.js';
import ParticipacionTemporada from '../../models/Equipo/ParticipacionTemporada.js';
import KarmaLog from '../../models/Plaza/KarmaLog.js';
import Lobby from '../../models/Plaza/Lobby.js';
import mongoose from 'mongoose';
import { esAdminDeEntidad } from '../../middleware/esAdminDeEntidad.js';
import verificarToken from '../../middleware/authMiddleware.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { verificarEntidad } from '../../middleware/verificarEntidad.js';
import Usuario from '../../models/Usuario.js';
import { getPaginationParams } from '../../utils/pagination.js';
import { tagValido, normalizarTag, tagEnUso } from '../../utils/tagJugador.js';
import { administradoresVisibles, usuarioOpcional } from '../../services/privacidadEmails.js';
import { signAccessToken, signRefreshToken } from '../../utils/jwt.js';
import { AuditoriaService } from '../../services/auditoriaService.js';
import { limpiarMotivo, tieneOtroDuenio } from '../../utils/reclamosJugador.js';
import { arbitrajeDeJugador } from '../../services/cuerpoArbitralService.js';
import { trayectoriaDeJugador } from '../../services/trayectoriaStaffService.js';
import { avisarReclamoNuevo, estadoReclamo, vincularFichaLibre } from '../../services/reclamosJugadorService.js';

/**
 * @swagger
 * tags:
 *   name: Jugadores
 *   description: Gestión de jugadores del sistema
 */

const { Types } = mongoose;
const router = express.Router();


router.get('/me/profile', verificarToken, async (req, res) => {
  try {
    const jugador = await Jugador.findOne({ userId: req.user.uid });
    if (!jugador) return res.status(404).json({ message: 'No tienes un perfil vinculado' });
    res.json(jugador);
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener perfil', error: error.message });
  }
});

// Para las pantallas de reclamo: su ficha, o el pedido que está esperando.
router.get('/me/reclamo', verificarToken, async (req, res) => {
  try {
    res.json(await estadoReclamo(req.user.uid));
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener tu reclamo', error: error.message });
  }
});

router.get('/me/stats', verificarToken, async (req, res) => {
  try {
    const jugador = await Jugador.findOne({ userId: req.user.uid });
    if (!jugador) return res.status(404).json({ message: 'No tienes un perfil vinculado' });

    const [ratings, karmaResult] = await Promise.all([
      PlayerRating.find({ playerId: jugador._id, competenciaId: null }).lean(),
      KarmaLog.aggregate([
        { $match: { targetPlayer: jugador._id } },
        { $group: { _id: null, total: { $sum: '$points' } } }
      ])
    ]);

    const eloGlobal = ratings.length > 0
      ? Math.round(ratings.reduce((s, r) => s + r.rating, 0) / ratings.length)
      : 1500;

    const breakdown = ratings.map(r => ({
      modalidad: r.modalidad,
      categoria: r.categoria,
      rating: r.rating,
      matchesPlayed: r.matchesPlayed,
      wins: r.wins,
      losses: r.losses,
    }));

    res.json({
      jugadorId: jugador._id,
      nombre: jugador.nombre,
      alias: jugador.alias,
      eloGlobal,
      karma: karmaResult[0]?.total ?? 0,
      breakdown,
    });
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener stats', error: error.message });
  }
});

/**
 * @swagger
 * /api/jugadores:
 *   post:
 *     summary: Crea un nuevo jugador
 *     tags: [Jugadores]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - nombre
 *             properties:
 *               nombre:
 *                 type: string
 *                 description: Nombre completo del jugador
 *               alias:
 *                 type: string
 *                 description: Apodo del jugador (opcional)
 *               genero:
 *                 type: string
 *                 enum: [masculino, femenino, otro]
 *                 description: Género del jugador
 *               foto:
 *                 type: string
 *                 description: URL de la foto del jugador
 *     responses:
 *       201:
 *         description: Jugador creado exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SuccessResponse'
 *       400:
 *         description: Datos de entrada inválidos
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       401:
 *         description: No autorizado - Se requiere autenticación
 *       500:
 *         description: Error del servidor
 */
router.post('/', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const { nombre, alias, genero, foto, tag } = req.body;
    if (!nombre) {
      return res.status(400).json({ message: 'El nombre es obligatorio' });
    }

    // ghostPlayer: true → el llamante (admin de competencia) crea un perfil para otra persona.
    // En ese caso se omite el chequeo de duplicado y el jugador queda sin userId (reclamable).
    const tagNuevo = tag === undefined || tag === null || tag === '' ? undefined : normalizarTag(tag);
    if (tagNuevo !== undefined) {
      if (!tagValido(tagNuevo)) return res.status(400).json({ message: 'Tag inválido: 3 a 24 caracteres, letras, números, punto o guion bajo', codigo: 'TAG_INVALIDO' });
      if (await tagEnUso(Jugador, tagNuevo)) return res.status(409).json({ message: 'Ese tag ya lo usa otro jugador', codigo: 'TAG_EN_USO' });
    }

    const isGhostCreation = !!req.body.ghostPlayer && req.user.rol !== 'admin';
    // Sólo un Super Admin puede vincular la ficha a otra cuenta. Para el resto, el userId del
    // body se ignora: si no, cualquiera podría crear una ficha "reclamada" a nombre de otro.
    const userIdVinculado = req.user.rol === 'admin'
      ? (req.body.userId || null)
      : (isGhostCreation ? null : req.user.uid);

    if (req.user.rol !== 'admin' && !isGhostCreation) {
      const yaTiene = await Jugador.findOne({ userId: req.user.uid });
      if (yaTiene) {
        return res.status(400).json({ message: 'Ya tienes un perfil vinculado: ' + yaTiene.nombre });
      }
    }

    const jugador = new Jugador({
      nombre,
      tag: tagNuevo,
      alias,
      genero,
      foto,
      userId: userIdVinculado,
      perfilReclamado: !!userIdVinculado,
      creadoPor: req.user.uid,
      administradores: [req.user.uid]
    });

    await jugador.save();
    res.status(201).json(jugador);
  } catch (error) {
    console.error('Error al guardar jugador:', error);
    res.status(400).json({ message: 'Error al guardar jugador', error: error.message });
  }
});

/**
 * @swagger
 * /api/jugadores/{id}/claim:
 *   post:
 *     summary: Solicita reclamar el perfil de un jugador
 *     tags: [Jugadores]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: ID del jugador a reclamar
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               motivo:
 *                 type: string
 *                 description: Por qué es suyo. Obligatorio si la ficha ya tiene dueño.
 *     responses:
 *       201:
 *         description: Solicitud de reclamo creada
 *       400:
 *         description: El perfil ya ha sido reclamado o el usuario ya es admin
 *       404:
 *         description: Jugador no encontrado
 */
router.post('/:id/claim', verificarToken, validarObjectId, async (req, res) => {
  try {
    const { id } = req.params;
    const uid = req.user.uid;

    const jugador = await Jugador.findById(id);
    if (!jugador) {
      return res.status(404).json({ message: 'Jugador no encontrado' });
    }

    if (jugador.userId && jugador.userId.toString() === uid) {
      return res.status(400).json({ message: 'Ya eres el dueño de este perfil' });
    }

    // Ficha con dueño: se puede disputar, contando por qué. Primero responde el dueño actual.
    const motivo = limpiarMotivo(req.body?.motivo);
    const disputa = jugador.perfilReclamado || tieneOtroDuenio(jugador, uid);
    if (disputa && !motivo) {
      return res.status(400).json({
        message: 'Este perfil ya ha sido reclamado por otro usuario. Para disputarlo, contá por qué es tuyo.',
        codigo: 'RECLAMO_REQUIERE_MOTIVO',
      });
    }

    // NUEVO: Validar que el usuario no tenga ya otro perfil reclamado
    const yaTienePerfil = await Jugador.findOne({ userId: uid });
    if (yaTienePerfil) {
      return res.status(400).json({ 
        message: 'No puedes reclamar más de un perfil. Ya tienes vinculado el perfil de ' + yaTienePerfil.nombre 
      });
    }

    const SolicitudEdicion = mongoose.model('SolicitudEdicion');

    const existente = await SolicitudEdicion.findOne({
      tipo: 'jugador-claim',
      creadoPor: uid,
      estado: 'pendiente'
    });

    if (existente && String(existente.entidad) !== id) {
      const otra = await Jugador.findById(existente.entidad).select('nombre').lean();
      return res.status(400).json({
        message: `Ya tenés una solicitud de reclamo pendiente${otra ? ` por ${otra.nombre}` : ''}. Cancelala para pedir otra ficha.`,
        codigo: 'RECLAMO_PENDIENTE',
      });
    }

    // Ficha libre: pasa a ser suya en el momento si el email está confirmado. Si no, queda el pedido y se
    // completa solo al confirmarlo (o si lo aprueba quien la maneja).
    if (!disputa) {
      const ficha = await vincularFichaLibre({ uid, jugadorId: id, solicitudId: existente?._id });
      if (ficha) {
        return res.status(201).json({ message: 'La ficha ya es tuya', vinculado: true, disputa: false, jugador: ficha });
      }
    }

    if (existente) {
      return res.status(400).json({ message: 'Ya tenés una solicitud de reclamo pendiente por esta ficha.', codigo: 'RECLAMO_PENDIENTE' });
    }

    const solicitud = new SolicitudEdicion({
      tipo: 'jugador-claim',
      entidad: id,
      creadoPor: uid,
      datosPropuestos: {
        jugadorId: id,
        userId: uid,
        ...(motivo ? { motivo } : {}),
      }
    });

    await solicitud.save();
    avisarReclamoNuevo(solicitud);

    const { pendiente } = await estadoReclamo(uid);
    res.status(201).json({
      message: 'Solicitud de reclamo enviada correctamente',
      solicitudId: solicitud._id,
      vinculado: false,
      faltaConfirmarEmail: Boolean(pendiente?.faltaConfirmarEmail),
      disputa,
    });
  } catch (error) {
    res.status(500).json({ message: 'Error al procesar la solicitud de reclamo', error: error.message });
  }
});

/**
 * @swagger
 * /api/jugadores/{id}/release-identity:
 *   post:
 *     summary: (Admin) Libera la identidad de un jugador
 *     tags: [Jugadores]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Identidad liberada exitosamente
 */
router.post('/:id/release-identity', verificarToken, validarObjectId, async (req, res) => {
  try {
    if (req.user.rol !== 'admin') {
      return res.status(403).json({ message: 'No tienes permisos para realizar esta acción' });
    }

    const { id } = req.params;
    const jugador = await Jugador.findById(id);
    if (!jugador) return res.status(404).json({ message: 'Jugador no encontrado' });

    jugador.userId = null;
    jugador.perfilReclamado = false;
    await jugador.save();

    res.json({ message: 'Identidad liberada. El perfil vuelve a ser fantasma.' });
  } catch (error) {
    res.status(500).json({ message: 'Error al liberar identidad', error: error.message });
  }
});

/**
 * @swagger
 * /api/jugadores/{id}/unclaim-admin:
 *   post:
 *     summary: (Admin) Fuerza la desvinculación de un perfil de un usuario
 *     tags: [Jugadores]
 *     security:
 *       - bearerAuth: []
 */
router.post('/:id/unclaim-admin', verificarToken, cargarRolDesdeBD, validarObjectId, async (req, res) => {
  try {
    if (req.user.rol !== 'admin') {
      return res.status(403).json({ message: 'Solo los administradores del sistema pueden forzar la desvinculación' });
    }

    const jugador = await Jugador.findById(req.params.id);
    if (!jugador) return res.status(404).json({ message: 'Jugador no encontrado' });

    jugador.userId = null;
    jugador.perfilReclamado = false;
    await jugador.save();

    res.json({ message: 'Perfil desvinculado correctamente' });
  } catch (error) {
    res.status(500).json({ message: 'Error al desvincular perfil', error: error.message });
  }
});

/**
 * @swagger
 * /api/jugadores/{id}/transfer-identity:
 *   post:
 *     summary: (Dueño) Transfiere la identidad a otro usuario o la libera
 *     description: Permite al dueño actual renunciar a su identidad o pasarla a otro ID de usuario.
 *     tags: [Jugadores]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               nuevoUserId:
 *                 type: string
 *                 description: ID del nuevo dueño (opcional, si no se envía, el perfil queda libre)
 *     responses:
 *       200:
 *         description: Transferencia exitosa
 */
router.post('/:id/transfer-identity', verificarToken, validarObjectId, async (req, res) => {
  try {
    const { id } = req.params;
    const { nuevoUserId, quitarmeComoAdmin } = req.body;
    const uid = req.user.uid;

    const jugador = await Jugador.findById(id);
    if (!jugador) return res.status(404).json({ message: 'Jugador no encontrado' });

    // Solo el dueño puede transferir su propia identidad
    if (!jugador.userId || jugador.userId.toString() !== uid) {
      return res.status(403).json({ message: 'Solo el dueño del perfil puede transferir su identidad' });
    }

    if (nuevoUserId) {
      jugador.userId = nuevoUserId;
      jugador.perfilReclamado = true;
      
      // Asegurar que el nuevo dueño sea admin
      if (!jugador.administradores.some(aid => aid.toString() === nuevoUserId.toString())) {
        jugador.administradores.push(nuevoUserId);
      }
    } else {
      // Si no hay nuevoUserId, es un self-release (renuncia)
      jugador.userId = null;
      jugador.perfilReclamado = false;
    }

    // Eva decide si quiere dejar de ser administradora
    if (quitarmeComoAdmin) {
      // Solo permitimos quitarse si hay otros admins (como Fran) 
      // para evitar dejar el perfil sin ningún responsable.
      if (jugador.administradores.length > 1) {
        jugador.administradores = jugador.administradores.filter(aid => aid.toString() !== uid);
      } else if (!nuevoUserId) {
        return res.status(400).json({ 
          message: 'No puedes quitarte como único administrador sin transferir la identidad a alguien más.' 
        });
      }
    }

    await jugador.save();
    res.json({ 
      message: nuevoUserId ? 'Identidad transferida exitosamente' : 'Has renunciado a la identidad de este perfil',
      removidoComoAdmin: quitarmeComoAdmin && !jugador.administradores.some(aid => aid.toString() === uid)
    });
  } catch (error) {
    res.status(500).json({ message: 'Error en la transferencia de identidad', error: error.message });
  }
});

/**
 * @swagger
 * /api/jugadores/admin:
 *   get:
 *     summary: Obtiene jugadores administrables por el usuario autenticado
 *     description: |
 *       Retorna una lista de jugadores que el usuario actual puede administrar.
 *       - Los administradores globales ven todos los jugadores.
 *       - Los usuarios normales solo ven los jugadores que ellos crearon o de los que son administradores.
 *     tags: [Jugadores]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *         description: Número de página para la paginación (comienza en 1)
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *           default: 10
 *         description: Cantidad de resultados por página (máx 100)
 *       - in: query
 *         name: sortBy
 *         schema:
 *           type: string
 *           enum: [nombre, createdAt]
 *           default: nombre
 *         description: Campo por el cual ordenar los resultados
 *       - in: query
 *         name: sortOrder
 *         schema:
 *           type: string
 *           enum: [asc, desc]
 *           default: asc
 *         description: Orden de clasificación (ascendente o descendente)
 *     responses:
 *       200:
 *         description: Lista de jugadores administrables obtenida exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Jugador'
 *                 pagination:
 *                   $ref: '#/components/schemas/Pagination'
 *                 total:
 *                   type: integer
 *                   description: Número total de jugadores que coinciden con los filtros
 *       400:
 *         description: Parámetros de consulta inválidos
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       401:
 *         description: No autorizado - Se requiere autenticación
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       403:
 *         description: Prohibido - No tienes permisos para acceder a este recurso
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       500:
 *         description: Error del servidor
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/admin', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const uid = req.user.uid;
    const rol = req.user.rol;

    let jugadores;

    if (rol === 'admin') {
      jugadores = await Jugador.find({}, 'nombre _id tag genero nacionalidad createdAt updatedAt').lean();
    } else {
      jugadores = await Jugador.find({
        $or: [
          { creadoPor: uid },
          { administradores: uid }
        ]
      }, 'nombre _id tag genero nacionalidad createdAt updatedAt').lean();
    }

    res.status(200).json(jugadores);
  } catch (error) {
    console.error('Error al obtener jugadores administrables:', error);
    res.status(500).json({ message: 'Error al obtener jugadores administrables' });
  }
});


/**
 * @swagger
 * /api/jugadores:
 *   get:
 *     summary: Obtiene todos los jugadores
 *     description: Retorna una lista de todos los jugadores registrados en el sistema
 *     tags: [Jugadores]
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 50
 *         description: Cantidad máxima de resultados a devolver
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *         description: Número de página para la paginación
 *       - in: query
 *         name: sortBy
 *         schema:
 *           type: string
 *           enum: [nombre, createdAt]
 *           default: nombre
 *         description: Campo por el cual ordenar los resultados
 *       - in: query
 *         name: sortOrder
 *         schema:
 *           type: string
 *           enum: [asc, desc]
 *           default: asc
 *         description: Orden de clasificación (ascendente o descendente)
 *     responses:
 *       200:
 *         description: Lista de jugadores obtenida exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Jugador'
 *       500:
 *         description: Error del servidor al obtener los jugadores
 */
const JUGADORES_SORT_FIELDS = ['nombre', 'createdAt'];

router.get('/', async (req, res) => {
  try {
    const { search, sortBy, sortOrder } = req.query;
    const { page, limit, skip } = getPaginationParams(req);
    const query = {};

    if (search) {
      // Se puede buscar por nombre o por tag. Un @ inicial ("@sofia") se ignora.
      // Cada palabra tiene que aparecer en alguno de los campos ("gomez juan" encuentra a "Juan Gómez").
      const palabras = regexPorPalabra(String(search).replace(/^\s*@/, ''));
      if (palabras.length) {
        query.$and = palabras.map((regex) => ({
          $or: [{ nombre: regex }, { tag: regex }, { alias: regex }, { dni: regex }],
        }));
      }
    }

    const sortField = JUGADORES_SORT_FIELDS.includes(sortBy) ? sortBy : 'nombre';
    const sortDirection = sortOrder === 'desc' ? -1 : 1;

    const solicitante = await usuarioOpcional(req);
    const esAdminGlobal = solicitante?.rol === 'admin';

    const [total, jugadores] = await Promise.all([
      Jugador.countDocuments(query),
      Jugador.find(query)
        .populate('userId', esAdminGlobal ? 'nombre email' : 'nombre')
        .limit(limit)
        .skip(skip)
        .sort({ [sortField]: sortDirection })
        .lean()
    ]);

    const playerIds = jugadores.map(j => j._id);
    const rankedIds = await PlayerRating.distinct('playerId', {
      playerId: { $in: playerIds },
      matchesPlayed: { $gt: 0 }
    });
    const rankedSet = new Set(rankedIds.map(id => id.toString()));
    const jugadoresConRanked = jugadores.map(j => ({
      ...j,
      isRanked: rankedSet.has(j._id.toString())
    }));

    res.status(200).json({
      items: jugadoresConRanked,
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit))
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});


/**
 * @swagger
 * /api/jugadores/{id}:
 *   get:
 *     summary: Obtiene un jugador por su ID
 *     description: |
 *       Retorna los detalles completos de un jugador específico, incluyendo información de sus administradores.
 *       
 *       ### Detalles adicionales:
 *       - Incluye información básica del jugador (nombre, alias, etc.)
 *       - Incluye lista de administradores con sus datos básicos (email, nombre)
 *       - Los campos sensibles como contraseñas nunca son incluidos
 *     tags: [Jugadores]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *           example: 5f8d0f3b5d7a8e4c3c8d4f5a
 *         description: ID único del jugador a consultar
 *     responses:
 *       200:
 *         description: Jugador encontrado exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Jugador'
 *             example:
 *               _id: 5f8d0f3b5d7a8e4c3c8d4f5a
 *               nombre: "Juan Pérez"
 *               alias: "JP"
 *               genero: "masculino"
 *               foto: "https://ejemplo.com/fotos/juan-perez.jpg"
 *               nacionalidad: "Argentina"
 *               administradores:
 *                 - _id: 507f1f77bcf86cd799439011
 *                   email: "admin@ejemplo.com"
 *                   nombre: "Admin Principal"
 *               createdAt: "2023-01-15T10:30:00.000Z"
 *               updatedAt: "2023-01-15T10:30:00.000Z"
 *       400:
 *         description: ID de jugador inválido o con formato incorrecto
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             example:
 *               message: "ID de jugador inválido"
 *               error: "Cast to ObjectId failed for value \"invalid-id\" at path \"_id\" for model \"Jugador\""
 *       404:
 *         description: No se encontró ningún jugador con el ID proporcionado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             example:
 *               message: "Jugador no encontrado"
 *       500:
 *         description: Error interno del servidor al procesar la solicitud
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/:id', validarObjectId, async (req, res) => {
  try {
    const jugador = await Jugador.findById(req.params.id)
      .populate('administradores', 'email nombre')
      .lean();

    if (!jugador) {
      return res.status(404).json({ message: 'Jugador no encontrado' });
    }

    jugador.administradores = await administradoresVisibles('jugador', jugador, await usuarioOpcional(req));

    // También podés poblar otras relaciones si lo necesitás
    res.status(200).json(jugador);
  } catch (error) {
    console.error('Error al obtener jugador:', error);
    res.status(500).json({ message: 'Error al obtener jugador' });
  }
});

/**
 * @swagger
 * /api/jugadores/{id}/arbitraje:
 *   get:
 *     summary: Partidos terminados que dirigió o en los que estuvo en la mesa
 *     tags: [Jugadores]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: "Cantidad de dirigidos, total por puesto y lista de partidos" }
 *       404: { description: Jugador no encontrado }
 */
router.get('/:id/arbitraje', validarObjectId, async (req, res) => {
  try {
    const jugador = await Jugador.findById(req.params.id).select('userId').lean();
    if (!jugador) return res.status(404).json({ message: 'Jugador no encontrado' });
    return res.json(await arbitrajeDeJugador(jugador.userId));
  } catch (error) {
    console.error('Error al obtener los partidos dirigidos:', error);
    return res.status(500).json({ message: 'Error al obtener los partidos dirigidos' });
  }
});

/**
 * @swagger
 * /api/jugadores/{id}/trayectoria-staff:
 *   get:
 *     summary: Equipos en los que fue DT, videoanalista o preparador físico, con período y partidos del equipo
 *     tags: [Jugadores]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: "Etapas; primero las actuales" }
 *       404: { description: Jugador no encontrado }
 */
router.get('/:id/trayectoria-staff', validarObjectId, async (req, res) => {
  try {
    const jugador = await Jugador.findById(req.params.id).select('userId').lean();
    if (!jugador) return res.status(404).json({ message: 'Jugador no encontrado' });
    return res.json(await trayectoriaDeJugador(jugador));
  } catch (error) {
    console.error('Error al obtener la trayectoria como staff:', error);
    return res.status(500).json({ message: 'Error al obtener la trayectoria como staff' });
  }
});

/**
 * @swagger
 * /api/jugadores/{id}/competencias:
 *   get:
 *     summary: Obtiene todas las competencias en las que participa un jugador
 *     tags: [Jugadores]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Lista de competencias
 */
router.get('/:id/competencias', validarObjectId, async (req, res) => {
  try {
    const jugadorId = req.params.id;
    console.log(`[Competencias] Buscando para jugador: ${jugadorId}`);
    
    // 1. Registro directo (JugadorCompetencia)
    const directRel = await JugadorCompetencia.find({ jugador: jugadorId })
      .populate({
        path: 'competencia',
        populate: { path: 'organizacion', select: 'nombre' }
      })
      .lean();
    console.log(`[Competencias] Directas: ${directRel.length}`);
    
    // 2. Ranked (PlayerRating)
    const ratings = await PlayerRating.find({ playerId: jugadorId, competenciaId: { $ne: null } })
      .populate({
        path: 'competenciaId',
        populate: { path: 'organizacion', select: 'nombre' }
      })
      .lean();
    console.log(`[Competencias] Ranked: ${ratings.length}`);
      
    // 3. Por Equipo (JugadorEquipo -> EquipoCompetencia)
    const teams = await JugadorEquipo.find({ jugador: jugadorId, estado: 'aceptado' }).lean();
    const teamIds = teams.map(t => t.equipo).filter(Boolean);
    console.log(`[Competencias] Equipos encontrados: ${teamIds.length}`);
    
    let teamComps = [];
    if (teamIds.length > 0) {
      teamComps = await EquipoCompetencia.find({ equipo: { $in: teamIds }, estado: 'aceptado' })
        .populate({
          path: 'competencia',
          populate: { path: 'organizacion', select: 'nombre' }
        })
        .lean();
    }
    console.log(`[Competencias] Competencias por equipo: ${teamComps.length}`);
    
    // 4. Determinar la temporada más "atractiva" (donde más jugó o la más reciente)
    const matchStats = await MatchPlayer.aggregate([
      // Sólo el histórico de cada competencia: los otros niveles repiten los mismos partidos.
      { $match: { playerId: new mongoose.Types.ObjectId(jugadorId), temporadaId: null, delta: { $ne: null } } },
      { $group: { 
          _id: { comp: '$competenciaId' }, 
          count: { $sum: 1 } 
      }},
      { $sort: { count: -1 } }
    ]);

    const compBestSeason = new Map();
    const compTotalMatches = new Map();

    matchStats.forEach(stat => {
      const cid = stat._id.comp?.toString();
      if (cid) {
        compTotalMatches.set(cid, (compTotalMatches.get(cid) || 0) + stat.count);
      }
    });

    // Buscar registros en temporadas por si no hay partidos
    const registrations = await JugadorTemporada.find({ jugador: jugadorId })
      .populate({
        path: 'participacionTemporada',
        select: 'temporada',
        populate: { path: 'temporada', select: 'competencia nombre' }
      })
      .lean();

    registrations.forEach(reg => {
      const temp = reg.participacionTemporada?.temporada;
      if (temp) {
        const cid = temp.competencia?.toString();
        const tid = temp._id?.toString();
        if (cid && !compBestSeason.has(cid)) {
          compBestSeason.set(cid, tid);
        }
      }
    });

    // Mapa de todas las temporadas jugadas por competencia (no solo la "preferida"),
    // para exponer `playedSeasonIds` — usado por la tab "Torneos" para mostrar solo
    // los badges de temporadas donde el jugador jugó realmente.
    const compPlayedSeasons = new Map(); // compId -> Map(seasonId -> {_id, nombre})

    const addPlayedSeason = (cid, temp) => {
      if (!cid || !temp?._id) return;
      const tid = temp._id.toString();
      if (!compPlayedSeasons.has(cid)) compPlayedSeasons.set(cid, new Map());
      const seasonsMap = compPlayedSeasons.get(cid);
      if (!seasonsMap.has(tid)) {
        seasonsMap.set(tid, { _id: temp._id, nombre: temp.nombre });
      }
    };

    registrations.forEach(reg => {
      const temp = reg.participacionTemporada?.temporada;
      if (temp) {
        const cid = temp.competencia?.toString();
        addPlayedSeason(cid, temp);
      }
    });

    // 5. Fallback: Temporada con más equipos de toda la competencia
    const uniqueCompIds = Array.from(new Set([
      ...directRel.map(r => r.competencia?._id?.toString()),
      ...ratings.map(r => r.competenciaId?._id?.toString()),
      ...teamComps.map(r => r.competencia?._id?.toString())
    ])).filter(Boolean);

    if (uniqueCompIds.length > 0) {
      const objectCompIds = uniqueCompIds.map(id => new mongoose.Types.ObjectId(id));
      
      const seasonsStats = await ParticipacionTemporada.aggregate([
        { $lookup: {
            from: 'temporadas',
            localField: 'temporada',
            foreignField: '_id',
            as: 'tempDoc'
        }},
        { $unwind: '$tempDoc' },
        { $match: { 'tempDoc.competencia': { $in: objectCompIds } } },
        { $group: {
            _id: { comp: '$tempDoc.competencia', temp: '$temporada' },
            teamCount: { $sum: 1 }
        }},
        { $sort: { teamCount: -1 } }
      ]);

      seasonsStats.forEach(stat => {
        const cid = stat._id.comp?.toString();
        const tid = stat._id.temp?.toString();
        if (cid && !compBestSeason.has(cid)) {
          compBestSeason.set(cid, tid);
        }
      });
    }

    // En una competencia ranked la temporada es el cuarto: se muestran los que jugó. Antes de 2027
    // manda la tabla de cada Temporada, que puede no tener su cuarto en RatingPeriodo.
    const periodos = await RatingPeriodo.find({ playerId: jugadorId, competenciaId: { $ne: null }, matchesPlayed: { $gt: 0 } })
      .select('competenciaId periodo').lean();
    const conTemporada = await PlayerRating.find({ playerId: jugadorId, competenciaId: { $ne: null }, temporadaId: { $ne: null }, matchesPlayed: { $gt: 0 } })
      .select('competenciaId temporadaId').lean();
    const previasDe = new Map();
    for (const cid of new Set([...periodos, ...conTemporada].map((r) => r.competenciaId.toString()))) {
      previasDe.set(cid, await temporadasPrevias(cid));
    }
    for (const { competenciaId, temporadaId } of conTemporada) {
      for (const [periodo, previa] of previasDe.get(competenciaId.toString())) {
        const repetido = periodos.some((r) => r.periodo === periodo && r.competenciaId.equals(competenciaId));
        if (previa._id.equals(temporadaId) && !repetido) periodos.push({ competenciaId, periodo });
      }
    }
    periodos.sort((a, b) => a.periodo.localeCompare(b.periodo));
    const conPeriodos = new Set();
    for (const { competenciaId, periodo } of periodos) {
      const cid = competenciaId.toString();
      if (!conPeriodos.has(cid)) compPlayedSeasons.set(cid, new Map());
      conPeriodos.add(cid);
      const temporada = temporadaDePeriodo(periodo);
      const previa = previasDe.get(cid).get(periodo);
      addPlayedSeason(cid, previa ? { ...temporada, nombre: `${previa.nombre} · ${temporada.nombre}` } : temporada);
      compBestSeason.set(cid, periodo);
    }

    // Unificar y quitar duplicados por ID de competencia
    const compMap = new Map();

    directRel.forEach(r => {
      if (r.competencia?._id || r.competencia?.id) {
        const c = r.competencia;
        const id = (c._id || c.id).toString();
        compMap.set(id, {
          ...c,
          id,
          matchCount: compTotalMatches.get(id) || 0,
          preferredSeasonId: compBestSeason.get(id),
          playedSeasonIds: Array.from((compPlayedSeasons.get(id) || new Map()).values())
        });
      }
    });

    ratings.forEach(r => {
      if (r.competenciaId?._id || r.competenciaId?.id) {
        const c = r.competenciaId;
        const id = (c._id || c.id).toString();
        compMap.set(id, {
          ...c,
          id,
          matchCount: compTotalMatches.get(id) || 0,
          preferredSeasonId: compBestSeason.get(id),
          playedSeasonIds: Array.from((compPlayedSeasons.get(id) || new Map()).values())
        });
      }
    });

    // Solo contar una competencia "por equipo" si el jugador tiene una inscripción
    // individual real (JugadorTemporada) en esa competencia -- que su equipo esté
    // anotado no implica que él haya participado del roster oficial de esa liga.
    const registeredCompIds = new Set(
      registrations
        .map(reg => reg.participacionTemporada?.temporada?.competencia?.toString())
        .filter(Boolean)
    );

    teamComps.forEach(r => {
      if (r.competencia?._id || r.competencia?.id) {
        const c = r.competencia;
        const id = (c._id || c.id).toString();
        if (!registeredCompIds.has(id)) return;
        compMap.set(id, {
          ...c,
          id,
          matchCount: compTotalMatches.get(id) || 0,
          preferredSeasonId: compBestSeason.get(id),
          playedSeasonIds: Array.from((compPlayedSeasons.get(id) || new Map()).values())
        });
      }
    });

    // El vínculo equipo->competencia real en la práctica se arma sobre todo vía
    // ParticipacionTemporada (equipo + temporada), no vía EquipoCompetencia (poco usado).
    // Por eso cualquier competencia con inscripción individual real (registeredCompIds,
    // ya construido arriba a partir de JugadorTemporada) tiene que entrar sí o sí, aunque
    // nunca haya aparecido en `teamComps` porque esa competencia no tiene un doc EquipoCompetencia.
    const missingRegisteredIds = Array.from(registeredCompIds).filter(id => !compMap.has(id));
    if (missingRegisteredIds.length > 0) {
      const Competencia = mongoose.model('Competencia');
      const extraComps = await Competencia.find({ _id: { $in: missingRegisteredIds } })
        .populate('organizacion', 'nombre')
        .lean();
      extraComps.forEach(c => {
        const id = c._id.toString();
        compMap.set(id, {
          ...c,
          id,
          matchCount: compTotalMatches.get(id) || 0,
          preferredSeasonId: compBestSeason.get(id),
          playedSeasonIds: Array.from((compPlayedSeasons.get(id) || new Map()).values())
        });
      });
    }

    const finalResult = Array.from(compMap.values());
    console.log(`[Competencias] Total unificadas: ${finalResult.length}`);
    res.json(finalResult);
  } catch (error) {
    console.error('Error al obtener competencias del jugador:', error);
    res.status(500).json({ message: 'Error al obtener competencias del jugador' });
  }
});

/**
 * @swagger
 * /api/jugadores/{id}:
 *   put:
 *     summary: Actualiza un jugador existente
 *     description: Actualiza los datos de un jugador. Requiere permisos de administración sobre el jugador.
 *     tags: [Jugadores]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: ID del jugador a actualizar
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               nombre:
 *                 type: string
 *                 description: Nombre completo del jugador
 *               alias:
 *                 type: string
 *                 description: Apodo del jugador
 *               genero:
 *                 type: string
 *                 enum: [masculino, femenino, otro]
 *                 description: Género del jugador
 *               foto:
 *                 type: string
 *                 description: URL de la foto del jugador
 *               nacionalidad:
 *                 type: string
 *                 description: Nacionalidad del jugador
 *               administradores:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Lista de IDs de usuarios administradores
 *     responses:
 *       200:
 *         description: Jugador actualizado exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Jugador'
 *       400:
 *         description: Datos de entrada inválidos
 *       401:
 *         description: No autorizado - Se requiere autenticación
 *       403:
 *         description: Prohibido - No tienes permisos para actualizar este jugador
 *       404:
 *         description: Jugador no encontrado
 *       500:
 *         description: Error del servidor al actualizar el jugador
 */
// El dueño de una ficha reclamada puede editar sus datos (no los administradores).
// Cualquier otro caso sigue por esAdminDeEntidad.
const permitirEdicionAlDueno = async (req, res, next) => {
  if (req.user?.uid) {
    const jugador = await Jugador.findById(req.params.id);
    if (jugador?.userId && jugador.userId === req.user.uid) {
      req.jugador = jugador;
      req.esDuenoDeFicha = true;
      return next();
    }
  }
  return esAdminDeEntidad(Jugador, 'jugador')(req, res, next);
};

router.put('/:id', validarObjectId, verificarToken, cargarRolDesdeBD, permitirEdicionAlDueno, async (req, res) => {
  try {
    const jugador = req.jugador; // ya validado por middleware
    const {
      nombre,
      alias,
      genero,
      foto,
      nacionalidad,
      administradores, // opcional, si quieres permitir actualizar admins
      tag
    } = req.body;

    if (tag !== undefined) {
      const nuevo = normalizarTag(tag);
      if (!tagValido(nuevo)) return res.status(400).json({ message: 'Tag inválido: 3 a 24 caracteres, letras, números, punto o guion bajo', codigo: 'TAG_INVALIDO' });
      if (await tagEnUso(Jugador, nuevo, jugador._id)) return res.status(409).json({ message: 'Ese tag ya lo usa otro jugador', codigo: 'TAG_EN_USO' });
      jugador.tag = nuevo;
    }

    if (nombre !== undefined) jugador.nombre = nombre;
    if (alias !== undefined) jugador.alias = alias;
    if (genero !== undefined) jugador.genero = genero;
    if (foto !== undefined) jugador.foto = foto;
    if (nacionalidad !== undefined) jugador.nacionalidad = nacionalidad;
    // Solo un admin de la ficha (o un admin global) cambia los administradores.
    if (!req.esDuenoDeFicha && administradores !== undefined && Array.isArray(administradores)) jugador.administradores = administradores;

    await jugador.save();
    res.status(200).json(jugador);
  } catch (error) {
    console.error('Error al actualizar jugador:', error);
    res.status(500).json({ message: 'Error al actualizar jugador', error: error.message });
  }
});

/**
 * @swagger
 * /api/jugadores/{id}/administradores:
 *   get:
 *     summary: Obtiene los administradores de un jugador
 *     description: |
 *       Retorna la lista de usuarios que tienen permisos de administración sobre un jugador específico.
 *       
 *       ### Detalles:
 *       - Solo los administradores del jugador o los administradores globales pueden ver esta información
 *       - Si hay un error al cargar la información detallada, se devuelven solo los IDs
 *     tags: [Jugadores]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *           example: 5f8d0f3b5d7a8e4c3c8d4f5a
 *         description: ID único del jugador
 *     responses:
 *       200:
 *         description: Lista de administradores obtenida exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 oneOf:
 *                   - $ref: '#/components/schemas/Usuario'
 *                   - type: string
 *                     description: ID del usuario (en caso de error al cargar detalles)
 *               example:
 *                 - _id: "507f1f77bcf86cd799439011"
 *                   email: "admin@example.com"
 *                   nombre: "Administrador Principal"
 *       400:
 *         description: ID de jugador inválido o formato incorrecto
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       401:
 *         description: No autorizado - Se requiere autenticación
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       403:
 *         description: Prohibido - No tienes permisos para ver los administradores de este jugador
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       404:
 *         description: No se encontró el jugador con el ID proporcionado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       500:
 *         description: Error interno del servidor al procesar la solicitud
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/:id/administradores', verificarEntidad(Jugador, 'id', 'jugador'), async (req, res) => {
  try {
    await req.jugador.populate('administradores', 'email nombre');
    res.status(200).json(await administradoresVisibles('jugador', req.jugador, await usuarioOpcional(req)));
  } catch (error) {
    console.error('Error al obtener administradores:', error);
    res.status(500).json({ message: 'Error al obtener administradores' });
  }
});

/**
 * @swagger
 * /api/jugadores/{id}/administradores:
 *   post:
 *     summary: Agrega un administrador a un jugador
 *     description: |
 *       Agrega un usuario como administrador de un jugador específico.
 *       Se puede especificar el usuario por su ID (adminUid) o por su email.
 *       Requiere permisos de administración sobre el jugador.
 *     tags: [Jugadores]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: ID del jugador al que se le agregará el administrador
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             oneOf:
 *               - required: [adminUid]
 *                 properties:
 *                   adminUid:
 *                     type: string
 *                     description: ID del usuario a agregar como administrador
 *               - required: [email]
 *                 properties:
 *                   email:
 *                     type: string
 *                     format: email
 *                     description: Email del usuario a agregar como administrador
 *     responses:
 *       200:
 *         description: Administrador agregado exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Jugador'
 *       400:
 *         description: Solicitud inválida (faltan parámetros o el usuario ya es administrador)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       401:
 *         description: No autorizado - Se requiere autenticación
 *       403:
 *         description: Prohibido - No tienes permisos para realizar esta acción
 *       404:
 *         description: Jugador o usuario no encontrado
 *       500:
 *         description: Error del servidor al agregar el administrador
 */
router.post('/:id/administradores', verificarToken, cargarRolDesdeBD, verificarEntidad(Jugador, 'id', 'jugador'), async (req, res) => {
  try {
    const uid = req.user.uid;
    const jugador = req.jugador;
    const { adminUid, email } = req.body;

    if (!adminUid && !email) {
      return res.status(400).json({ message: 'Se requiere adminUid o email' });
    }

    let usuarioAdminId = adminUid;

    // Si mandan un email, buscamos el UID correspondiente
    if (email && !adminUid) {
      const usuario = await usuarioPorEmail(email);
      if (!usuario) return res.status(404).json({ message: 'Usuario no encontrado' });
      usuarioAdminId = usuario._id.toString();
    }

    const esAdmin =
      jugador.creadoPor?.toString() === uid ||
      (jugador.administradores || []).some((a) => a.toString() === uid);

    if (!esAdmin && req.user.rol !== 'admin') {
      return res.status(403).json({ message: 'No autorizado para modificar administradores' });
    }

    if (!jugador.administradores.includes(usuarioAdminId)) {
      jugador.administradores.push(usuarioAdminId);
      await jugador.save();
    }

    await jugador.populate('administradores', 'email nombre');
    res.status(200).json({ administradores: jugador.administradores });
  } catch (error) {
    console.error('Error al agregar administrador:', error);
    res.status(500).json({ message: 'Error al agregar administrador' });
  }
});

/**
 * @swagger
 * /api/jugadores/{id}/administradores/{adminId}:
 *   delete:
 *     summary: Quita un administrador de un jugador
 *     description: Elimina los permisos de administración de un usuario sobre un jugador específico.
 *     tags: [Jugadores]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: ID del jugador
 *       - in: path
 *         name: adminId
 *         required: true
 *         schema:
 *           type: string
 *         description: ID del administrador a quitar
 *     responses:
 *       200:
 *         description: Administrador quitado correctamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 administradores:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       _id:
 *                         type: string
 *                       email:
 *                         type: string
 *                       nombre:
 *                         type: string
 *       400:
 *         description: "Solicitud inválida (ej: intentando quitar al único administrador)"
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   example: "No se puede quitar al único administrador"
 *       401:
 *         description: No autorizado - Se requiere autenticación
 *       403:
 *         description: Prohibido - No tienes permisos para modificar este jugador
 *       404:
 *         description: No se encontró el jugador o el administrador
 *       500:
 *         description: Error del servidor al procesar la solicitud
 */
router.delete('/:id/administradores/:adminId', verificarToken, esAdminDeEntidad(Jugador, 'jugador'), async (req, res) => {
  try {
    const { id, adminId } = req.params;
    
    // Verificar que el jugador existe (ya está verificado por esAdminDeEntidad)
    const jugador = req.jugador;

    // Verificar que el administrador existe
    const admin = await Usuario.findById(adminId);
    if (!admin) {
      return res.status(404).json({ message: 'El administrador no existe' });
    }

    // Verificar que el administrador está en la lista
    if (!jugador.administradores.includes(adminId)) {
      return res.status(400).json({ message: 'El usuario no es administrador de este jugador' });
    }

    // Verificar que no se está quitando al último administrador
    if (jugador.administradores.length === 1) {
      return res.status(400).json({ message: 'No se puede quitar al único administrador' });
    }

    // Quitar el administrador
    jugador.administradores = jugador.administradores.filter(id => id.toString() !== adminId);
    await jugador.save();

    await jugador.populate('administradores', 'email nombre');
    res.status(200).json({ administradores: jugador.administradores });
  } catch (error) {
    console.error('Error al quitar administrador:', error);
    res.status(500).json({ message: 'Error al quitar administrador' });
  }
});

const INVITACION_TTL_DIAS = 7;
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

/**
 * @swagger
 * /api/jugadores/{id}/invitaciones:
 *   post:
 *     summary: Genera un link de invitación de un solo uso para que otra persona reclame este perfil
 *     description: |
 *       Cualquier administrador actual del jugador (creador, administradores, o admin global)
 *       puede generar el link. Invalida cualquier invitación pendiente previa del mismo jugador.
 *     tags: [Jugadores]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       201:
 *         description: Invitación creada
 *       400:
 *         description: El perfil ya fue reclamado
 *       404:
 *         description: Jugador no encontrado
 */
router.post('/:id/invitaciones', verificarToken, esAdminDeEntidad(Jugador, 'jugador'), async (req, res) => {
  try {
    const jugador = req.jugador;

    if (jugador.perfilReclamado) {
      return res.status(400).json({ message: 'Este perfil ya fue reclamado, no se puede invitar' });
    }

    await InvitacionJugador.deleteMany({ jugador: jugador._id, usedAt: null });

    const rawToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + INVITACION_TTL_DIAS * 24 * 60 * 60 * 1000);

    await InvitacionJugador.create({
      jugador: jugador._id,
      tokenHash: hashToken(rawToken),
      creadoPor: req.user.uid,
      expiresAt,
    });

    res.status(201).json({ token: rawToken, expiresAt });
  } catch (error) {
    console.error('Error al generar invitación:', error);
    res.status(500).json({ message: 'Error al generar invitación' });
  }
});

/**
 * @swagger
 * /api/jugadores/invitaciones/{token}:
 *   get:
 *     summary: Previsualiza una invitación de reclamo por token (público)
 *     tags: [Jugadores]
 *     parameters:
 *       - in: path
 *         name: token
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Datos del jugador a reclamar
 *       404:
 *         description: Invitación no encontrada
 *       410:
 *         description: Invitación expirada o ya utilizada
 */
router.get('/invitaciones/:token', async (req, res) => {
  try {
    const invitacion = await InvitacionJugador.findOne({ tokenHash: hashToken(req.params.token) })
      .populate('jugador', 'nombre tag alias foto perfilReclamado');

    if (!invitacion) {
      return res.status(404).json({ message: 'Invitación no encontrada' });
    }
    if (invitacion.usedAt || invitacion.expiresAt < new Date()) {
      return res.status(410).json({ message: 'Esta invitación ya no es válida' });
    }

    res.json({ jugador: invitacion.jugador });
  } catch (error) {
    console.error('Error al previsualizar invitación:', error);
    res.status(500).json({ message: 'Error al previsualizar invitación' });
  }
});

/**
 * @swagger
 * /api/jugadores/invitaciones/{token}/claim:
 *   post:
 *     summary: Registra una cuenta nueva y reclama el perfil de jugador asociado al token (público)
 *     tags: [Jugadores]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [nombre, email, password]
 *             properties:
 *               nombre:
 *                 type: string
 *               email:
 *                 type: string
 *               password:
 *                 type: string
 *     responses:
 *       201:
 *         description: Cuenta creada y perfil reclamado
 *       400:
 *         description: Datos inválidos o email ya registrado
 *       404:
 *         description: Invitación no encontrada
 *       410:
 *         description: Invitación expirada o ya utilizada
 */
router.post('/invitaciones/:token/claim', async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const { nombre, email, password } = req.body || {};
    if (!email || !password || !nombre) {
      return res.status(400).json({ message: 'nombre, email y password son requeridos' });
    }
    if (password.length < 8) {
      return res.status(400).json({ message: 'La contraseña debe tener al menos 8 caracteres' });
    }

    const invitacion = await InvitacionJugador.findOne({ tokenHash: hashToken(req.params.token) });
    if (!invitacion) {
      return res.status(404).json({ message: 'Invitación no encontrada' });
    }
    if (invitacion.usedAt || invitacion.expiresAt < new Date()) {
      return res.status(410).json({ message: 'Esta invitación ya no es válida' });
    }

    if (await emailEnUso(email)) {
      return res.status(400).json({ message: 'El email ya está registrado' });
    }

    const jugador = await Jugador.findById(invitacion.jugador);
    if (!jugador) {
      return res.status(404).json({ message: 'Jugador no encontrado' });
    }
    if (jugador.perfilReclamado) {
      return res.status(400).json({ message: 'Este perfil ya fue reclamado' });
    }

    let user;
    await session.withTransaction(async () => {
      const passwordHash = await bcrypt.hash(password, 10);
      const _id = new mongoose.Types.ObjectId().toString();

      [user] = await Usuario.create([{ _id, email, nombre, rol: 'lector', passwordHash, provider: 'local' }], { session });

      const before = { userId: jugador.userId, perfilReclamado: jugador.perfilReclamado };

      jugador.userId = user._id;
      jugador.perfilReclamado = true;
      if (!jugador.administradores.some((aid) => aid.toString() === user._id)) {
        jugador.administradores.push(user._id);
      }
      await jugador.save({ session });

      invitacion.usedAt = new Date();
      await invitacion.save({ session });

      await AuditoriaService.registrar(
        user._id,
        'Jugador',
        jugador._id,
        'UPDATE',
        { before, after: { userId: jugador.userId, perfilReclamado: jugador.perfilReclamado } },
        req
      );
    });

    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user);

    res.status(201).json({
      user: { id: user._id, email: user.email, nombre: user.nombre, rol: user.rol },
      accessToken,
      refreshToken,
      jugadorId: jugador._id,
    });
  } catch (error) {
    console.error('Error al reclamar invitación:', error);
    res.status(500).json({ message: 'Error al reclamar invitación' });
  } finally {
    await session.endSession();
  }
});


/**
 * @swagger
 * /api/jugadores/{id}:
 *   delete:
 *     summary: Elimina un jugador del sistema
 *     description: |
 *       Elimina permanentemente un jugador y todos sus datos asociados.
 *       
 *       ### Permisos requeridos:
 *       - El usuario debe ser administrador del jugador o tener rol de administrador global
 *       - No se puede eliminar un jugador que tenga relaciones activas (equipos, estadísticas, etc.)
 *     tags: [Jugadores]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *           example: 5f8d0f3b5d7a8e4c3c8d4f5a
 *         description: ID único del jugador a eliminar
 *     responses:
 *       200:
 *         description: Jugador eliminado exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   example: "Jugador eliminado correctamente"
 *                 jugador:
 *                   $ref: '#/components/schemas/Jugador'
 *       400:
 *         description: |
 *           Solicitud inválida. Posibles razones:
 *           - El ID del jugador no es válido
 *           - El jugador tiene relaciones activas que impiden su eliminación
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       401:
 *         description: No autorizado - Se requiere autenticación mediante token JWT
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       403:
 *         description: |
 *           Prohibido - El usuario autenticado no tiene permisos para eliminar este jugador.
 *           Solo los administradores del jugador o los administradores globales pueden realizar esta acción.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       404:
 *         description: No se encontró ningún jugador con el ID proporcionado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       500:
 *         description: Error interno del servidor al procesar la solicitud
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *     securitySchemes:
 *       bearerAuth:
 *         type: http
 *         scheme: bearer
 *         bearerFormat: JWT
 */
router.delete('/:id', verificarToken, esAdminDeEntidad(Jugador, 'jugador'), async (req, res) => {
  try {
    const jugador = req.jugador; // Cargado por esAdminDeEntidad
    // Borrarlo dejaría sus partidos y su puesto en los rankings a nombre de nadie.
    if (await MatchPlayer.exists({ playerId: jugador._id, delta: { $ne: null } })) {
      return res.status(409).json({ message: 'Este jugador tiene partidos ranked y no se puede eliminar. Si está duplicado, pedí que lo unan con el otro perfil.' });
    }
    await jugador.deleteOne();   // ✅ Esto dispara el pre('remove')
    await PlayerRating.deleteMany({ playerId: jugador._id }); // filas sin partidos
    res.status(200).json({ message: 'Jugador eliminado correctamente' });
  } catch (error) {
    res.status(500).json({ message: 'Error al eliminar jugador' });
  }
});

/**
 * @swagger
 * /api/jugadores/{id}/radar:
 *   get:
 *     summary: Obtiene las estadísticas tipo radar del jugador
 *     tags: [Jugadores]
 */
router.get('/:id/radar', async (req, res) => {
  try {
    const { id } = req.params;
    const { modalidad, categoria } = req.query;

    // 1. Get Master Ranking (Level 1)
    const ratingQuery = { playerId: id, competenciaId: null };
    if (modalidad) ratingQuery.modalidad = modalidad;
    if (categoria) ratingQuery.categoria = categoria;

    // Sin modalidad/categoria puede haber varios documentos Master (uno por combinación);
    // en ese caso usamos el de mayor rating en vez de un findOne arbitrario.
    let masterRating;
    if (modalidad || categoria) {
      masterRating = await PlayerRating.findOne(ratingQuery).lean();
    } else {
      const topRatings = await PlayerRating.find(ratingQuery).sort({ rating: -1 }).limit(1).lean();
      masterRating = topRatings[0] || null;
    }
    
    // 1.1. Get Karma Stats
    const karmaStats = await KarmaLog.aggregate([
      { $match: { targetPlayer: new mongoose.Types.ObjectId(id) } },
      { $group: { _id: null, totalKarma: { $sum: '$points' } } }
    ]);
    const totalKarma = karmaStats.length > 0 ? karmaStats[0].totalKarma : 0;

    // 1.2. Get Plaza Stats (Partidos oficiales que no pertenecen a una competencia/liga)
    // IMPORTANT: We filter by Level 1 records (comp:null, temp:null) to count actual physical matches
    const baseQuery = { 
      playerId: id,
      competenciaId: null,
      temporadaId: null
    };
    if (modalidad) baseQuery.modalidad = modalidad;
    if (categoria) baseQuery.categoria = categoria;

    // To get ALL matches (Ranked + Unranked), we combine MatchPlayer with explicit Set Stats
    const rankedMatchIds = await MatchPlayer.distinct('partidoId', baseQuery);
    
    const unrankedQuery = {
      _id: { $nin: rankedMatchIds },
      "sets.statsJugadoresSet.jugador": id
    };
    if (modalidad) unrankedQuery.modalidad = modalidad;
    if (categoria) unrankedQuery.categoria = categoria;
    
    const unrankedMatchIds = await mongoose.model('Partido').distinct('_id', unrankedQuery);

    const totalMatches = rankedMatchIds.length + unrankedMatchIds.length;
    const winsMatchPlayer = await MatchPlayer.countDocuments({ ...baseQuery, win: true });
    
    // We'd need to calculate wins for unranked too, but delta-based wins are only in MatchPlayer
    // For now, winrate is based on ranked matches which have the 'win' field ready.
    const wins = winsMatchPlayer; 

    // League matches have a Level 2 record (comp != null, temp: null)
    const leagueQuery = {
      playerId: id,
      competenciaId: { $ne: null },
      temporadaId: null
    };
    if (modalidad) leagueQuery.modalidad = modalidad;
    if (categoria) leagueQuery.categoria = categoria;

    const leagueMatchesCount = await MatchPlayer.countDocuments(leagueQuery);
    const plazaMatches = totalMatches - leagueMatchesCount;

    // 2. Get Recent Match History to calculate tendency (Always use Level 1 to avoid duplicates)
    // We still prefer MatchPlayer for tendency because it has the Delta
    const recentMatches = await MatchPlayer.find(baseQuery)
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    
    // IF NO MATCHES - Return unranked profile
    if (totalMatches === 0) {
      return res.json({
        power: 0,
        stamina: 0,
        precision: 0,
        consistency: 0,
        versatility: 0,
        elo: 0,
        totalMatches: 0,
        winrate: 0,
        isUnranked: true
      });
    }

    // Competitive Rhythm (Last 30 days) - Use Level 1 to avoid triple counting
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const matchesLast30Days = await MatchPlayer.countDocuments({ 
      ...baseQuery,
      createdAt: { $gte: thirtyDaysAgo } 
    });
    
    // Power: Based on absolute ELO rating. 2400+ is 100.
    const power = Math.min(100, Math.max(20, ((masterRating?.rating || 1500) - 1000) / 14));
    
    // Stamina (Option A): 50% Veterancy (250 matches) + 50% Rhythm (12 matches last 30 days)
    const veterancy = Math.min(50, (totalMatches / 250) * 50);
    const rhythm = Math.min(50, (matchesLast30Days / 12) * 50);
    const stamina = Math.max(10, veterancy + rhythm);
    
    // Precision: Based on Winrate. 70% winrate is 100.
    const winrate = totalMatches > 0 ? (wins / totalMatches) : 0.5;
    const precision = Math.min(100, Math.max(20, (winrate / 0.7) * 100));
    
    // Consistency: Inverse of delta variance in last 10 matches.
    const lastDeltas = recentMatches.slice(0, 10).map(m => Math.abs(m.delta || 0));
    const avgDelta = lastDeltas.length > 0 ? lastDeltas.reduce((a, b) => a + b, 0) / lastDeltas.length : 15;
    const consistency = Math.min(100, Math.max(20, 100 - (avgDelta * 2)));

    // Versatility: Number of different Competitions played. 5+ is 100.
    const uniqueComps = await MatchPlayer.distinct('competenciaId', { playerId: id });
    const versatility = Math.min(100, Math.max(20, (uniqueComps.filter(c => c).length / 5) * 100));

    res.json({
      power: Math.round(power),
      stamina: Math.round(stamina),
      precision: Math.round(precision),
      consistency: Math.round(consistency),
      versatility: Math.round(versatility),
      elo: masterRating?.rating || 1500,
      totalMatches,
      winrate: Math.round(winrate * 100),
      karma: totalKarma,
      plazaMatches
    });
  } catch (error) {
    console.error('Error in radar calc:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * @swagger
 * /api/jugadores/{id}/history:
 *   get:
 *     summary: Obtiene el historial unificado de partidos (Liga y Plaza)
 *     tags: [Jugadores]
 */
router.get('/:id/history', async (req, res) => {
  try {
    const { id } = req.params;
    const { modalidad, categoria } = req.query;

    const Partido = mongoose.model('Partido');

    // 1. Get Ranked Matches (from MatchPlayer Level 1)
    const mpQuery = { playerId: id, competenciaId: null, temporadaId: null };
    if (modalidad) mpQuery.modalidad = modalidad;
    if (categoria) mpQuery.categoria = categoria;

    const rankedMatches = await MatchPlayer.find(mpQuery)
      .populate({
        path: 'partidoId',
        select: 'marcadorLocal marcadorVisitante fecha modalidad categoria lobbyId isRanked estado competencia equipoLocal equipoVisitante',
        // Deep-populate competencia/equipos dentro de partidoId para tener los documentos completos (nombre, escudo)
        populate: [
          { path: 'competencia', select: 'nombre logo verificado' },
          { path: 'equipoLocal', select: 'nombre escudo' },
          { path: 'equipoVisitante', select: 'nombre escudo' }
        ]
      })
      .lean();

    const rankedIds = rankedMatches.map(m => m.partidoId?._id?.toString()).filter(id => id);

    // 2. Get Unranked Matches (from Partido where stats exist but no MatchPlayer entry)
    const pQuery = {
      _id: { $nin: rankedIds },
      "sets.statsJugadoresSet.jugador": id
    };
    if (modalidad) pQuery.modalidad = modalidad;
    if (categoria) pQuery.categoria = categoria;

    const unrankedMatches = await Partido.find(pQuery)
      .select('marcadorLocal marcadorVisitante fecha modalidad categoria lobbyId isRanked estado competencia equipoLocal equipoVisitante sets')
      .populate('competencia', 'nombre logo verificado')
      .populate('equipoLocal', 'nombre escudo')
      .populate('equipoVisitante', 'nombre escudo')
      .lean();

    // 2.b Partidos de competencia donde el jugador figura en la alineación (JugadorPartido).
    // No tienen estadísticas individuales — solo sabemos que estuvo convocado y cómo salió el
    // equipo — pero es el grueso del historial de liga, que si no queda invisible.
    const yaIncluidos = [...rankedIds, ...unrankedMatches.map(p => p._id.toString())];
    const convocatorias = await JugadorPartido.find({ jugador: id }).select('partido equipo').lean();
    const equipoPorPartido = new Map(
      convocatorias.filter(c => c.partido).map(c => [c.partido.toString(), c.equipo?.toString()])
    );

    const cQuery = {
      _id: { $in: convocatorias.map(c => c.partido).filter(Boolean), $nin: yaIncluidos },
    };
    if (modalidad) cQuery.modalidad = modalidad;
    if (categoria) cQuery.categoria = categoria;

    const convocadoMatches = await Partido.find(cQuery)
      .select('marcadorLocal marcadorVisitante fecha modalidad categoria lobbyId isRanked estado competencia equipoLocal equipoVisitante')
      .populate('competencia', 'nombre logo verificado')
      .populate('equipoLocal', 'nombre escudo')
      .populate('equipoVisitante', 'nombre escudo')
      .lean();

    // 3. Format and Merge — shape compatible con `Partido` (id, fecha, estado, marcadorLocal,
    // marcadorVisitante, modalidad, categoria, equipoLocal, equipoVisitante, competencia)
    const formattedRanked = rankedMatches.map(m => {
      const p = m.partidoId;
      if (!p) return null;
      return {
        partido: {
          id: p._id,
          fecha: p.fecha || m.createdAt,
          estado: p.estado,
          marcadorLocal: p.marcadorLocal,
          marcadorVisitante: p.marcadorVisitante,
          modalidad: m.modalidad || p.modalidad,
          categoria: m.categoria || p.categoria,
          equipoLocal: p.equipoLocal,
          equipoVisitante: p.equipoVisitante,
          competencia: p.competencia
        },
        isRanked: true,
        eloDelta: m.delta,
        win: m.win
      };
    }).filter(m => m);

    const formattedUnranked = unrankedMatches.map(p => {
      const ownScore = p.marcadorLocal;
      const oppScore = p.marcadorVisitante;

      return {
        partido: {
          id: p._id,
          fecha: p.fecha,
          estado: p.estado,
          marcadorLocal: p.marcadorLocal,
          marcadorVisitante: p.marcadorVisitante,
          modalidad: p.modalidad,
          categoria: p.categoria,
          equipoLocal: p.equipoLocal,
          equipoVisitante: p.equipoVisitante,
          competencia: p.competencia
        },
        isRanked: false,
        eloDelta: 0,
        win: ownScore > oppScore // Simplified
      };
    });

    // Acá sí sabemos de qué lado jugaba (lo dice el JugadorPartido), así que el resultado se
    // calcula bien — a diferencia de la rama de arriba, que asume siempre local.
    const formattedConvocado = convocadoMatches.map(p => {
      const equipoJugador = equipoPorPartido.get(p._id.toString());
      const localId = (p.equipoLocal?._id || p.equipoLocal)?.toString();
      const esLocal = !!equipoJugador && !!localId && equipoJugador === localId;
      const propio = esLocal ? p.marcadorLocal : p.marcadorVisitante;
      const rival = esLocal ? p.marcadorVisitante : p.marcadorLocal;

      return {
        partido: {
          id: p._id,
          fecha: p.fecha,
          estado: p.estado,
          marcadorLocal: p.marcadorLocal,
          marcadorVisitante: p.marcadorVisitante,
          modalidad: p.modalidad,
          categoria: p.categoria,
          equipoLocal: p.equipoLocal,
          equipoVisitante: p.equipoVisitante,
          competencia: p.competencia
        },
        isRanked: false,
        eloDelta: 0,
        win: typeof propio === 'number' && typeof rival === 'number' ? propio > rival : false
      };
    });

    const allMatches = [...formattedRanked, ...formattedUnranked, ...formattedConvocado]
      .sort((a, b) => new Date(b.partido.fecha) - new Date(a.partido.fecha));

    // Paginado opt-in: sin ?page/?limit se responde el array plano de siempre (tope 50) para no
    // romper builds viejos de Public que siguen cacheados en Vercel tras un deploy del backend.
    const quierePaginado = req.query.page !== undefined || req.query.limit !== undefined;
    if (!quierePaginado) {
      return res.json(allMatches.slice(0, 50));
    }

    const { page, limit, skip } = getPaginationParams(req);
    return res.json({
      items: allMatches.slice(skip, skip + limit),
      total: allMatches.length,
      page,
      limit,
      pages: Math.ceil(allMatches.length / limit) || 0,
    });
  } catch (error) {
    console.error('Error in history endpoint:', error);
    res.status(500).json({ message: 'Error al obtener historial', error: error.message });
  }
});

export default router;
