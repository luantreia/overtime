import { sinCamposProtegidos } from '../../utils/camposProtegidos.js';
import express from 'express';
import { regexBusqueda } from '../../utils/escapeRegex.js';
import JugadorPartido from '../../models/Jugador/JugadorPartido.js';
import JugadorFase from '../../models/Jugador/JugadorFase.js';
import EquipoPartido from '../../models/Equipo/EquipoPartido.js';
import verificarToken from '../../middleware/authMiddleware.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { equiposConFormacionPropia, hasMatchPermission } from '../../services/matchPermissionService.js';

const router = express.Router();

// La formación la carga quien tiene `match.lineup` (organizador, creador/admins del partido,
// planillero asignado) y, en un amistoso, cada equipo la suya. Nadie cambia de partido una fila; de
// equipo, sólo quien puede con todo el partido.
const puedeCargarFormacion = async (req, res, next) => {
  try {
    const fila = req.params.id
      ? await JugadorPartido.findById(req.params.id).select('partido equipo').lean()
      : { partido: req.body?.partido, equipo: req.body?.equipo };
    if (!fila?.partido) return res.status(400).json({ error: 'Se requiere el partido para validar permisos' });
    const quien = { partidoId: String(fila.partido), usuarioId: req.user?.uid, rolGlobal: req.user?.rol };
    if (await hasMatchPermission({ ...quien, permission: 'match.lineup' })) {
      req.camposFijos = ['partido'];
      return next();
    }
    if ((await equiposConFormacionPropia(quien)).includes(String(fila.equipo || ''))) {
      req.camposFijos = ['partido', 'equipo', 'equipoPartido'];
      return next();
    }
    return res.status(403).json({ error: 'No tenés permisos suficientes sobre este partido' });
  } catch (error) {
    console.error('Error validando permisos de formación:', error);
    return res.status(500).json({ error: 'Error interno validando permisos de partido' });
  }
};

/**
 * @swagger
 * tags:
 *   name: JugadorPartido
 *   description: Gestión de las participaciones de jugadores en partidos
 */

/**
 * @swagger
 * components:
 *   schemas:
 *     JugadorPartido:
 *       type: object
 *       required:
 *         - jugador
 *         - partido
 *         - equipo
 *         - jugadorTemporada
 *       properties:
 *         _id:
 *           type: string
 *           description: ID único de la participación del jugador en el partido
 *         jugador:
 *           type: string
 *           description: Referencia al jugador
 *         partido:
 *           type: string
 *           description: Referencia al partido
 *         equipo:
 *           type: string
 *           description: Referencia al equipo del jugador en este partido
 *         jugadorTemporada:
 *           type: string
 *           description: Referencia a la relación jugador-temporada
 *         titular:
 *           type: boolean
 *           description: Indica si el jugador es titular en el partido
 *           default: false
 *         posicionInicial:
 *           type: string
 *           description: Posición inicial del jugador en el partido
 *         sustitutoDe:
 *           type: string
 *           description: Referencia al jugador al que sustituye (si es suplente)
 *         minutoEntrada:
 *           type: number
 *           description: Minuto en el que entró el jugador al partido
 *         minutoSalida:
 *           type: number
 *           description: Minuto en el que salió el jugador del partido
 *         motivoCambio:
 *           type: string
 *           description: Razón del cambio (lesión, táctica, etc.)
 *         tarjetaAmarilla:
 *           type: boolean
 *           description: Indica si el jugador recibió tarjeta amarilla
 *           default: false
 *         tarjetaRoja:
 *           type: boolean
 *           description: Indica si el jugador recibió tarjeta roja
 *           default: false
 *         goles:
 *           type: number
 *           description: Cantidad de goles anotados en el partido
 *           default: 0
 *         autogoles:
 *           type: number
 *           description: Cantidad de autogoles anotados en el partido
 *           default: 0
 *         asistencias:
 *           type: number
 *           description: Cantidad de asistencias realizadas en el partido
 *           default: 0
 *         atajadas:
 *           type: number
 *           description: Cantidad de atajadas realizadas (para arqueros)
 *           default: 0
 *         golesRecibidos:
 *           type: number
 *           description: Cantidad de goles recibidos (para arqueros)
 *           default: 0
 *         creadoPor:
 *           type: string
 *           description: ID del usuario que creó el registro
 *         createdAt:
 *           type: string
 *           format: date-time
 *           description: Fecha de creación
 *         updatedAt:
 *           type: string
 *           format: date-time
 *           description: Fecha de última actualización
 *       example:
 *         _id: 5f8d0f3b5d7a8e4c3c8d4f5a
 *         jugador: 5f8d0f3b5d7a8e4c3c8d4f5b
 *         partido: 5f8d0f3b5d7a8e4c3c8d4f5c
 *         equipo: 5f8d0f3b5d7a8e4c3c8d4f5d
 *         jugadorTemporada: 5f8d0f3b5d7a8e4c3c8d4f5e
 *         titular: true
 *         posicionInicial: "delantero"
 *         tarjetaAmarilla: false
 *         tarjetaRoja: false
 *         goles: 2
 *         asistencias: 1
 *         creadoPor: "auth0|1234567890"
 *         createdAt: "2023-01-15T10:30:00.000Z"
 *         updatedAt: "2023-01-15T10:30:00.000Z"
 */

/**
 * @swagger
 * /api/jugador-partido:
 *   get:
 *     summary: Obtiene las participaciones de jugadores en partidos
 *     description: |
 *       Retorna una lista de participaciones de jugadores en partidos.
 *       Permite filtrar por ID de partido y/o ID de equipo.
 *     tags: [JugadorPartido]
 *     parameters:
 *       - in: query
 *         name: partido
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID del partido para filtrar las participaciones
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5c
 *       - in: query
 *         name: equipo
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID del equipo para filtrar las participaciones
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5d
 *     responses:
 *       200:
 *         description: Lista de participaciones de jugadores en partidos obtenida exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/JugadorPartido'
 *             example:
 *               - _id: 5f8d0f3b5d7a8e4c3c8d4f5a
 *                 jugador: 
 *                   _id: 5f8d0f3b5d7a8e4c3c8d4f5b
 *                   nombre: "Juan Pérez"
 *                   numero: 10
 *                   alias: "JP"
 *                   foto: "https://ejemplo.com/fotos/juan-perez.jpg"
 *                 partido: 5f8d0f3b5d7a8e4c3c8d4f5c
 *                 equipo:
 *                   _id: 5f8d0f3b5d7a8e4c3c8d4f5d
 *                   nombre: "Equipo Rojo"
 *                   escudo: "https://ejemplo.com/escudos/rojo.png"
 *                   tipo: "club"
 *                 titular: true
 *                 posicionInicial: "delantero"
 *                 goles: 2
 *                 asistencias: 1
 *                 tarjetaAmarilla: false
 *                 tarjetaRoja: false
 *                 createdAt: "2023-01-15T10:30:00.000Z"
 *                 updatedAt: "2023-01-15T10:30:00.000Z"
 *       400:
 *         description: Error en los parámetros de consulta
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       500:
 *         description: Error del servidor al obtener los datos
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/', async (req, res) => {
  try {
    const { partido, equipo } = req.query;
    const filtro = {};
    if (partido) filtro.partido = partido;
    if (equipo) filtro.equipo = equipo;

    const items = await JugadorPartido.find(filtro)
      // Hay registros viejos con un email guardado acá, y esta ruta es pública.
      .select('-creadoPor')
      .populate({
        path: 'jugador',
        select: 'nombre numero alias foto',
      })
      .populate({
        path: 'jugadorTemporada',
        populate: {
          path: 'jugadorEquipo',
          populate: {
            path: 'jugador',
            select: 'nombre tag alias foto',
          },
        },
      })
      .populate({
        path: 'equipo',
        select: 'nombre escudo tipo',
      })
      .lean();

    res.json(items);
  } catch (err) {
    console.error('Error en GET jugador-partido:', err);
    res.status(500).json({ error: 'Error al obtener jugadores del partido' });
  }
});

/**
 * @swagger
 * /api/jugador-partido/opciones:
 *   get:
 *     summary: Opciones de JugadorFase desde un EquipoPartido
 *     description: Lista JugadorFase asociados a la ParticipacionFase del EquipoPartido indicado, excluyendo los ya agregados al mismo partido y equipo.
 *     tags: [JugadorPartido]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: equipoPartido
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *       - in: query
 *         name: q
 *         schema:
 *           type: string
 *         description: Filtro por nombre o alias del jugador
 *     responses:
 *       200:
 *         description: Lista de opciones
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
router.get('/opciones', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const { equipoPartido, q } = req.query;
    const mongoose = await import('mongoose');
    if (!equipoPartido || !mongoose.default.Types.ObjectId.isValid(equipoPartido)) {
      return res.status(400).json({ message: 'equipoPartido inválido' });
    }

    const ep = await EquipoPartido.findById(equipoPartido)
      .populate('equipo', 'creadoPor administradores nombre')
      .populate('partido', 'creadoPor administradores nombrePartido fecha')
      .populate('participacionFase', '_id');
    if (!ep) return res.status(404).json({ message: 'EquipoPartido no encontrado' });
    if (!ep.participacionFase) return res.status(400).json({ message: 'EquipoPartido sin participacionFase' });

    const uid = req.user?.uid;
    const rol = (req.user?.rol || '').toLowerCase?.();
    const esAdminEquipo = ep.equipo?.creadoPor?.toString() === uid || (ep.equipo?.administradores || []).map(id => id?.toString?.()).includes(uid);
    const esAdminPartido = ep.partido?.creadoPor?.toString() === uid || (ep.partido?.administradores || []).map(id => id?.toString?.()).includes(uid);
    if (!(esAdminEquipo || esAdminPartido || rol === 'admin')) {
      return res.status(403).json({ message: 'No autorizado' });
    }

    // Ya agregados en este partido-equipo
    const ya = await JugadorPartido.find({ partido: ep.partido._id, equipo: ep.equipo._id }).select('jugadorTemporada').lean();
    const usados = new Set(ya.map(x => x.jugadorTemporada?.toString()));

    const lista = await JugadorFase.find({ participacionFase: ep.participacionFase._id })
      .populate({
        path: 'jugadorTemporada',
        populate: {
          path: 'jugadorEquipo',
          populate: { path: 'jugador', select: 'nombre tag alias foto nacionalidad' }
        }
      })
      .lean();

    let opciones = lista
      .filter(jf => jf?.jugadorTemporada?._id && !usados.has(jf.jugadorTemporada._id.toString()))
      .map(jf => ({
        _id: jf._id,
        jugadorTemporada: jf.jugadorTemporada?._id,
        jugador: jf.jugadorTemporada?.jugadorEquipo?.jugador ? {
          _id: jf.jugadorTemporada.jugadorEquipo.jugador._id,
          nombre: jf.jugadorTemporada.jugadorEquipo.jugador.nombre,
          alias: jf.jugadorTemporada.jugadorEquipo.jugador.alias,
          foto: jf.jugadorTemporada.jugadorEquipo.jugador.foto,
          nacionalidad: jf.jugadorTemporada.jugadorEquipo.jugador.nacionalidad
        } : null,
        rol: jf.rol,
        estado: jf.estado,
      }));

    if (q) {
      const regex = regexBusqueda(q);
      opciones = opciones.filter(o => (o.jugador?.nombre && regex.test(o.jugador.nombre)) || (o.jugador?.alias && regex.test(o.jugador.alias)));
    }

    return res.json(opciones);
  } catch (err) {
    console.error('Error en GET /jugador-partido/opciones:', err);
    res.status(500).json({ message: 'Error al obtener opciones', error: err.message });
  }
});

/**
 * @swagger
 * /api/jugador-partido:
 *   post:
 *     summary: Crea una nueva participación de jugador en un partido
 *     description: |
 *       Crea un nuevo registro de participación de un jugador en un partido.
 *       Requiere autenticación y permisos de administrador.
 *       Crea automáticamente estadísticas iniciales para el jugador en el partido.
 *     tags: [JugadorPartido]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - jugador
 *               - partido
 *               - equipo
 *               - jugadorTemporada
 *             properties:
 *               jugador:
 *                 type: string
 *                 format: ObjectId
 *                 description: ID del jugador
 *                 example: 5f8d0f3b5d7a8e4c3c8d4f5b
 *               partido:
 *                 type: string
 *                 format: ObjectId
 *                 description: ID del partido
 *                 example: 5f8d0f3b5d7a8e4c3c8d4f5c
 *               equipo:
 *                 type: string
 *                 format: ObjectId
 *                 description: ID del equipo del jugador
 *                 example: 5f8d0f3b5d7a8e4c3c8d4f5d
 *               jugadorTemporada:
 *                 type: string
 *                 format: ObjectId
 *                 description: ID de la relación jugador-temporada
 *                 example: 5f8d0f3b5d7a8e4c3c8d4f5e
 *               titular:
 *                 type: boolean
 *                 description: Indica si el jugador es titular
 *                 default: false
 *               posicionInicial:
 *                 type: string
 *                 description: Posición inicial del jugador en el partido
 *                 example: "delantero"
 *     responses:
 *       201:
 *         description: Participación de jugador creada exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/JugadorPartido'
 *       400:
 *         description: Datos de entrada inválidos o faltantes
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             example:
 *               error: "Datos de entrada inválidos"
 *       401:
 *         description: No autorizado - Se requiere autenticación
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       403:
 *         description: Prohibido - No tiene permisos para realizar esta acción
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       500:
 *         description: Error del servidor al crear la participación
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
// Antes estas tres rutas solo pedían estar logueado: cualquier usuario registrado podía sumar o
// sacar jugadores de la convocatoria de cualquier partido.
router.post('/', verificarToken, cargarRolDesdeBD, puedeCargarFormacion, async (req, res) => {
  try {
    const nuevo = new JugadorPartido({
      ...req.body,
      creadoPor: req.user.uid,
    });

    const guardado = await nuevo.save();

    // Crear automáticamente estadísticas iniciales para este jugador en el partido
    try {
      const { default: EstadisticasJugadorPartido } = await import('../../models/Jugador/EstadisticasJugadorPartido.js');

      const estadisticasIniciales = new EstadisticasJugadorPartido({
        jugadorPartido: guardado._id,
        throws: 0,
        hits: 0,
        outs: 0,
        catches: 0,
        creadoPor: req.user.uid,
      });

      await estadisticasIniciales.save();
      console.log('✅ EstadisticasJugadorPartido iniciales creadas para jugador:', guardado._id);
    } catch (statsError) {
      console.error('⚠️ Error creando estadísticas iniciales:', statsError);
      // No fallar la petición principal
    }

    res.status(201).json(guardado);
  } catch (err) {
    console.error('Error en POST jugador-partido:', err);
    res.status(400).json({ error: err.message });
  }
});

/**
 * @swagger
 * /api/jugador-partido/{id}:
 *   put:
 *     summary: Actualiza una participación de jugador en un partido
 *     description: |
 *       Actualiza los datos de una participación existente de un jugador en un partido.
 *       Requiere autenticación y permisos de administrador.
 *     tags: [JugadorPartido]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID de la participación a actualizar
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5a
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               titular:
 *                 type: boolean
 *                 description: Indica si el jugador es titular
 *               posicionInicial:
 *                 type: string
 *                 description: Posición inicial del jugador en el partido
 *                 example: "delantero"
 *               minutoEntrada:
 *                 type: number
 *                 description: Minuto en que el jugador entró al partido
 *               minutoSalida:
 *                 type: number
 *                 description: Minuto en que el jugador salió del partido
 *               motivoCambio:
 *                 type: string
 *                 description: Razón del cambio (lesión, táctica, etc.)
 *               tarjetaAmarilla:
 *                 type: boolean
 *                 description: Indica si el jugador recibió tarjeta amarilla
 *               tarjetaRoja:
 *                 type: boolean
 *                 description: Indica si el jugador recibió tarjeta roja
 *               goles:
 *                 type: number
 *                 description: Cantidad de goles anotados
 *               asistencias:
 *                 type: number
 *                 description: Cantidad de asistencias realizadas
 *               atajadas:
 *                 type: number
 *                 description: Cantidad de atajadas realizadas (para arqueros)
 *               golesRecibidos:
 *                 type: number
 *                 description: Cantidad de goles recibidos (para arqueros)
 *     responses:
 *       200:
 *         description: Participación de jugador actualizada exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/JugadorPartido'
 *       400:
 *         description: Datos de entrada inválidos
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       401:
 *         description: No autorizado - Se requiere autenticación
 *       403:
 *         description: Prohibido - No tiene permisos para realizar esta acción
 *       404:
 *         description: No se encontró la participación con el ID proporcionado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       500:
 *         description: Error del servidor al actualizar la participación
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.put('/:id', validarObjectId, verificarToken, cargarRolDesdeBD, puedeCargarFormacion, async (req, res) => {
  try {
    const item = await JugadorPartido.findById(req.params.id);
    if (!item) return res.status(404).json({ error: 'No encontrado' });

    Object.assign(item, sinCamposProtegidos(req.body, req.camposFijos));
    const actualizado = await item.save();
    res.json(actualizado);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * @swagger
 * /api/jugador-partido/{id}:
 *   delete:
 *     summary: Elimina una participación de jugador en un partido
 *     description: |
 *       Elimina permanentemente un registro de participación de un jugador en un partido.
 *       Requiere autenticación y permisos de administrador.
 *     tags: [JugadorPartido]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID de la participación a eliminar
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5a
 *     responses:
 *       200:
 *         description: Participación de jugador eliminada exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 mensaje:
 *                   type: string
 *                   example: "Participación eliminada correctamente"
 *       400:
 *         description: ID inválido o con formato incorrecto
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       401:
 *         description: No autorizado - Se requiere autenticación
 *       403:
 *         description: Prohibido - No tiene permisos para realizar esta acción
 *       404:
 *         description: No se encontró la participación con el ID proporcionado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       500:
 *         description: Error del servidor al eliminar la participación
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.delete('/:id', validarObjectId, verificarToken, cargarRolDesdeBD, puedeCargarFormacion, async (req, res) => {
  try {
    const item = await JugadorPartido.findById(req.params.id);
    if (!item) return res.status(404).json({ error: 'No encontrado' });

    // Eliminar también las estadísticas asociadas
    try {
      const { default: EstadisticasJugadorPartido } = await import('../../models/Jugador/EstadisticasJugadorPartido.js');
      await EstadisticasJugadorPartido.deleteMany({ jugadorPartido: req.params.id });
      console.log('✅ EstadisticasJugadorPartido eliminadas para jugador:', req.params.id);
    } catch (statsError) {
      console.error('⚠️ Error eliminando estadísticas:', statsError);
      // No fallar la petición principal
    }

    await item.deleteOne();
    res.json({ mensaje: 'Eliminado' });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar' });
  }
});

export default router;
