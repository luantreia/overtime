import express from 'express';
import { regexBusqueda } from '../../utils/escapeRegex.js';
import mongoose from 'mongoose';
import JugadorEquipo from '../../models/Jugador/JugadorEquipo.js';
import  Jugador from '../../models/Jugador/Jugador.js';
import Equipo from '../../models/Equipo/Equipo.js';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import { contratoSolapado, mensajeSolapamiento } from '../../services/contratoEquipoService.js';

const router = express.Router();
const { Types } = mongoose;

/**
 * @swagger
 * tags:
 *   name: JugadorEquipo
 *   description: Gestión de las relaciones entre jugadores y equipos
 */

// --- Middleware: Verifica si usuario puede gestionar una solicitud
async function esAdminEquipoOJugadorSolicitante(req, res, next) {
  const { id } = req.params;
  const usuarioId = req.user.uid;
  const rol = (req.user.rol || '').toLowerCase?.() || 'lector';

  if (!Types.ObjectId.isValid(id)) return res.status(400).json({ message: 'ID inválido' });

  const relacion = await JugadorEquipo.findById(id);
  if (!relacion) return res.status(404).json({ message: 'Relación no encontrada' });

  const [equipo, jugador] = await Promise.all([
    Equipo.findById(relacion.equipo),
    Jugador.findById(relacion.jugador),
  ]);

  if (!equipo || !jugador) return res.status(404).json({ message: 'Equipo o jugador no encontrados' });

  const esAdminEquipo =
    equipo.creadoPor?.toString() === usuarioId ||
    equipo.administradores?.includes(usuarioId) ||
    rol === 'admin';

  const esAdminJugador =
    jugador.creadoPor?.toString() === usuarioId ||
    jugador.administradores?.includes(usuarioId) ||
    rol === 'admin';

  const esSolicitante = relacion.solicitadoPor?.toString() === usuarioId;

  if (!esAdminEquipo && !esAdminJugador && !esSolicitante) {
    return res.status(403).json({ message: 'No tienes permisos para modificar esta relación' });
  }

  req.relacion = relacion;
  req.equipo = equipo;
  req.jugador = jugador;
  next();
}

/**
 * Autorización para crear una relación jugador-equipo.
 * Mismos roles que aprueban la solicitud equivalente en solicitudesMeta
 * ('jugador-equipo-crear': adminEquipo | adminJugador). Sin esto, cualquier
 * usuario con sesión podía fichar a cualquier jugador en cualquier equipo.
 */
async function puedeCrearRelacionJugadorEquipo(req, res, next) {
  try {
    const usuarioId = req.user?.uid;
    const rol = (req.user?.rol || '').toLowerCase();
    const { jugadorId, equipoId } = req.body;

    if (!usuarioId) {
      return res.status(401).json({ message: 'No autorizado' });
    }

    if (rol === 'admin') return next();

    if (!Types.ObjectId.isValid(equipoId || '') || !Types.ObjectId.isValid(jugadorId || '')) {
      return res.status(400).json({ message: 'jugadorId y equipoId deben ser IDs válidos' });
    }

    const [equipo, jugador] = await Promise.all([
      Equipo.findById(equipoId).select('creadoPor administradores').lean(),
      Jugador.findById(jugadorId).select('creadoPor administradores').lean(),
    ]);

    if (!equipo) return res.status(404).json({ message: 'Equipo no encontrado' });
    if (!jugador) return res.status(404).json({ message: 'Jugador no encontrado' });

    const esAdminDe = (entidad) =>
      String(entidad.creadoPor || '') === String(usuarioId) ||
      (entidad.administradores || []).some((adminId) => String(adminId) === String(usuarioId));

    // Un contrato directo (ya 'aceptado') necesita el consentimiento de las DOS partes, igual que
    // la solicitud 'jugador-equipo-crear' (aprobadores: adminEquipo y adminJugador). Antes
    // alcanzaba con una sola y eso salteaba el consentimiento de la otra (auditoría #15).
    // Excepción: una ficha de jugador sin administradores (nadie la reclamó) no tiene a quién
    // pedirle consentimiento, así que el admin del equipo puede ficharla.
    const jugadorSinDuenio = !(jugador.administradores || []).length;
    if (!esAdminDe(equipo) || (!esAdminDe(jugador) && !jugadorSinDuenio)) {
      return res.status(403).json({
        message: 'Para crear el contrato directo tenés que administrar el equipo y el jugador. Si no, mandá una solicitud de fichaje para que la otra parte la apruebe.',
      });
    }

    return next();
  } catch (error) {
    console.error('Error validando permisos de creación jugador-equipo:', error);
    return res.status(500).json({ message: 'Error interno al verificar permisos' });
  }
}

// --- Utilidad: Determina si la solicitud fue hecha por el equipo
function fueHechaPorEquipo(relacion, equipo) {
  const solicitante = relacion.solicitadoPor?.toString();
  return equipo.creadoPor?.toString() === solicitante || equipo.administradores?.includes(solicitante);
}

/**
 * @swagger
 * /api/jugador-equipo:
 *   get:
 *     summary: Obtiene las relaciones entre jugadores y equipos
 *     description: |
 *       Retorna una lista de relaciones entre jugadores y equipos.
 *       Permite filtrar por ID de jugador o ID de equipo.
 *       Requiere autenticación.
 *     tags: [JugadorEquipo]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: jugador
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID del jugador para filtrar las relaciones
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5b
 *       - in: query
 *         name: equipo
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID del equipo para filtrar las relaciones
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5c
 *     responses:
 *       200:
 *         description: Lista de relaciones jugador-equipo obtenida exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/JugadorEquipo'
 *             example:
 *               - _id: 5f8d0f3b5d7a8e4c3c8d4f5a
 *                 jugador:
 *                   _id: 5f8d0f3b5d7a8e4c3c8d4f5b
 *                   nombre: "Juan Pérez"
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       500:
 *         description: Error del servidor al obtener las relaciones
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/', async (req, res) => {
  try {
    const { jugador, equipo } = req.query;
    if (!jugador && !equipo) return res.status(400).json({ message: 'Debe indicar jugador o equipo' });

    const filtro = {};
    if (jugador) filtro.jugador = jugador;
    if (equipo) filtro.equipo = equipo;

    const relaciones = await JugadorEquipo.find(filtro)
      .populate('jugador', 'nombre alias genero foto') // Added foto
      .populate('equipo', 'nombre escudo')
      .lean();

    /**
     * `vigencia` es un campo DERIVADO que se agrega a cada contrato. No se guarda.
     *
     * `estado` y las fechas son dos ejes distintos y confundirlos causó bugs reales. `estado`
     * dice qué pasó con el VÍNCULO ('aceptado' = se aprobó, 'baja' = se cortó a propósito);
     * `desde`/`hasta` dicen en qué PERÍODO vale. Un contrato puede estar perfectamente
     * 'aceptado' y a la vez vencido: nadie lo dio de baja, simplemente se cumplió el plazo.
     *
     * Tratar 'aceptado' como "está en el equipo hoy" hacía que jugadores con contrato vencido
     * siguieran apareciendo en el plantel y en las convocatorias. Se calcula acá, una sola vez,
     * para que las 6 apps no tengan cada una su versión de la regla — que es exactamente cómo
     * empiezan a diferir.
     */
    const ahora = Date.now();
    const conVigencia = relaciones.map((r) => {
      let vigencia;
      if (r.estado === 'baja') vigencia = 'baja';
      else if (r.estado !== 'aceptado') vigencia = 'pendiente';
      else if (r.desde && new Date(r.desde).getTime() > ahora) vigencia = 'futuro';
      // `hasta` vacío es contrato abierto, no vencido.
      else if (r.hasta && new Date(r.hasta).getTime() < ahora) vigencia = 'vencido';
      else vigencia = 'vigente';

      return { ...r, vigencia };
    });

    res.status(200).json(conVigencia);
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener contratos', error: error.message });
  }
});

/**
 * @swagger
 * /api/jugador-equipo:
 *   post:
 *     summary: Crea una relación jugador-equipo directamente
 *     description: |
 *       Crea una relación activa entre un jugador y un equipo.
 *       Requiere autenticación.
 *     tags: [JugadorEquipo]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - jugadorId
 *               - equipoId
 *             properties:
 *               jugadorId:
 *                 type: string
 *                 format: ObjectId
 *               equipoId:
 *                 type: string
 *                 format: ObjectId
 *               rol:
 *                 type: string
 *               desde:
 *                 type: string
 *                 format: date
 *               hasta:
 *                 type: string
 *                 format: date
 *     responses:
 *       201:
 *         description: Relación creada exitosamente
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 */
router.post('/', verificarToken, cargarRolDesdeBD, puedeCrearRelacionJugadorEquipo, async (req, res) => {
  try {
    const { jugadorId, equipoId, rol, desde, hasta } = req.body;
    if (!jugadorId || !equipoId) {
      return res.status(400).json({ message: 'jugadorId y equipoId son obligatorios' });
    }

    /**
     * Se chequea SOLAPAMIENTO, no "existe un contrato aceptado".
     *
     * La guarda anterior fallaba en las dos direcciones: bloqueaba volver a fichar a un jugador
     * cuyo contrato ya había vencido —porque un contrato vencido sigue estando 'aceptado'— y a
     * la vez no impedía que se creara un segundo contrato superpuesto desde el otro camino de
     * alta, el de aprobar una solicitud, que no chequeaba nada.
     */
    const desdeEfectivo = desde || new Date();
    const choque = await contratoSolapado({
      jugador: jugadorId,
      equipo: equipoId,
      desde: desdeEfectivo,
      hasta,
    });
    if (choque) {
      return res.status(409).json({ message: mensajeSolapamiento(choque) });
    }

    const relacion = new JugadorEquipo({
      jugador: jugadorId,
      equipo: equipoId,
      rol: rol || 'jugador',
      desde: desdeEfectivo,
      hasta,
      estado: 'aceptado',
      origen: 'equipo',
      creadoPor: req.user.uid
    });

    await relacion.save();
    
    // Devolver poblado
    const poblado = await JugadorEquipo.findById(relacion._id)
      .populate('jugador', 'nombre alias genero')
      .populate('equipo', 'nombre escudo');

    res.status(201).json(poblado);
  } catch (error) {
    res.status(500).json({ message: 'Error al crear relación', error: error.message });
  }
});

/**
 * @swagger
 * /api/jugador-equipo/opciones:
 *   get:
 *     summary: Obtiene opciones disponibles para crear nuevas relaciones
 *     description: |
 *       Retorna una lista de jugadores disponibles para un equipo específico o
 *       una lista de equipos disponibles para un jugador específico.
 *       Requiere autenticación y permisos de administración.
 *     tags: [JugadorEquipo]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: equipo
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID del equipo para buscar jugadores disponibles
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5c
 *       - in: query
 *         name: jugador
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID del jugador para buscar equipos disponibles
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5b
 *       - in: query
 *         name: q
 *         schema:
 *           type: string
 *         description: Término de búsqueda para filtrar resultados
 *     responses:
 *       200:
 *         description: Lista de opciones disponibles obtenida exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   _id:
 *                     type: string
 *                     format: ObjectId
 *                     description: ID del jugador o equipo
 *                   nombre:
 *                     type: string
 *                     description: Nombre del jugador o equipo
 *                   alias:
 *                     type: string
 *                     description: Alias o tipo del jugador o equipo
 *                   foto:
 *                     type: string
 *                     description: URL de la foto del jugador (solo para jugadores)
 *                   nacionalidad:
 *                     type: string
 *                     description: Nacionalidad del jugador (solo para jugadores)
 *                   pais:
 *                     type: string
 *                     description: País del equipo (solo para equipos)
 *                   escudo:
 *                     type: string
 *                     description: URL del escudo del equipo (solo para equipos)
 *             examples:
 *               jugadores:
 *                 value:
 *                   - _id: 5f8d0f3b5d7a8e4c3c8d4f5b
 *                     nombre: "Juan Pérez"
 *                     alias: "JP"
 *                     foto: "https://ejemplo.com/fotos/juan-perez.jpg"
 *                     nacionalidad: "Argentina"
 *               equipos:
 *                 value:
 *                   - _id: 5f8d0f3b5d7a8e4c3c8d4f5c
 *                     nombre: "Equipo Rojo"
 *                     alias: "club"
 *                     pais: "Argentina"
 *                     escudo: "https://ejemplo.com/escudos/rojo.png"
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       500:
 *         description: Error del servidor al obtener las opciones
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/opciones', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const { equipo, jugador, q } = req.query;
    const usuarioId = req.user.uid;
    const rol = (req.user.rol || '').toLowerCase?.();

    if ((equipo && jugador) || (!equipo && !jugador)) {
      return res.status(400).json({ message: 'Debe indicar solo jugador o equipo' });
    }

    if (equipo) {
      if (!Types.ObjectId.isValid(equipo)) {
        return res.status(400).json({ message: 'Equipo inválido' });
      }

      const equipoDB = await Equipo.findById(equipo).lean();
      if (!equipoDB) return res.status(404).json({ message: 'Equipo no encontrado' });

      const esAdminEquipo =
        rol === 'admin' ||
        equipoDB.creadoPor?.toString() === usuarioId ||
        (equipoDB.administradores || []).map(id => id?.toString?.()).includes(usuarioId);

      if (!esAdminEquipo) return res.status(403).json({ message: 'No autorizado' });

      const relaciones = await JugadorEquipo.find({
        equipo,
        estado: { $in: ['pendiente', 'aceptado'] }
      }).select('jugador').lean();

      const jugadoresOcupados = new Set(relaciones.map(rel => rel.jugador?.toString()));

      const filtrosJugador = {
        _id: { $nin: Array.from(jugadoresOcupados) }
      };

      if (q) {
        const regex = regexBusqueda(q);
        filtrosJugador.$or = [{ nombre: regex }];
        filtrosJugador.$or.push({ alias: regex });
      }

      const jugadoresDisponibles = await Jugador.find(filtrosJugador)
        .select('nombre alias foto nacionalidad')
        .sort({ nombre: 1 })
        .limit(50)
        .lean();

      const opciones = jugadoresDisponibles
        .filter(j => j?._id && !jugadoresOcupados.has(j._id.toString()))
        .map(j => ({
          _id: j._id,
          nombre: j.nombre,
          alias: j.alias,
          foto: j.foto,
          nacionalidad: j.nacionalidad
        }));

      return res.status(200).json(opciones);
    }

    if (!Types.ObjectId.isValid(jugador)) {
      return res.status(400).json({ message: 'Jugador inválido' });
    }

    const jugadorDB = await Jugador.findById(jugador).lean();
    if (!jugadorDB) return res.status(404).json({ message: 'Jugador no encontrado' });

    const esAdminJugador =
      rol === 'admin' ||
      jugadorDB.creadoPor?.toString() === usuarioId ||
      (jugadorDB.administradores || []).map(id => id?.toString?.()).includes(usuarioId);

    if (!esAdminJugador) return res.status(403).json({ message: 'No autorizado' });

    const relacionesJugador = await JugadorEquipo.find({
      jugador,
      estado: { $in: ['pendiente', 'aceptado'] }
    }).select('equipo').lean();

    const equiposOcupados = new Set(relacionesJugador.map(rel => rel.equipo?.toString()));

    const filtrosEquipo = {
      _id: { $nin: Array.from(equiposOcupados) }
    };

    if (q) {
      const regex = regexBusqueda(q);
      filtrosEquipo.$or = [{ nombre: regex }, { tipo: regex }, { pais: regex }];
    }

    const equiposDisponibles = await Equipo.find(filtrosEquipo)
      .select('nombre tipo pais escudo')
      .sort({ nombre: 1 })
      .limit(50)
      .lean();

    const opcionesEquipos = equiposDisponibles
      .filter(eq => eq?._id && !equiposOcupados.has(eq._id.toString()))
      .map(eq => ({
        _id: eq._id,
        nombre: eq.nombre,
        alias: eq.tipo,
        pais: eq.pais,
        escudo: eq.escudo
      }));

    return res.status(200).json(opcionesEquipos);
  } catch (error) {
    console.error('Error en GET /opciones jugador-equipo:', error);
    res.status(500).json({ message: 'Error al obtener opciones', error: error.message });
  }
});




/**
 * @swagger
 * /api/jugador-equipo/{id}:
 *   get:
 *     summary: Obtiene una relación jugador-equipo por ID
 *     description: |
 *       Obtiene los detalles de una relación específica entre un jugador y un equipo.
 *       El usuario debe ser administrador del jugador, administrador del equipo o el solicitante original.
 *       Requiere autenticación.
 *     tags: [JugadorEquipo]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID de la relación jugador-equipo
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5a
 *     responses:
 *       200:
 *         description: Relación jugador-equipo obtenida exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/JugadorEquipo'
 *             example:
 *               _id: 5f8d0f3b5d7a8e4c3c8d4f5a
 *               jugador:
 *                 _id: 5f8d0f3b5d7a8e4c3c8d4f5b
 *                 nombre: "Juan Pérez"
 *                 alias: "JP"
 *                 creadoPor: "auth0|1234567890"
 *                 administradores: ["auth0|1234567890"]
 *               equipo:
 *                 _id: 5f8d0f3b5d7a8e4c3c8d4f5c
 *                 nombre: "Equipo Rojo"
 *                 escudo: "https://ejemplo.com/escudos/rojo.png"
 *                 creadoPor: "auth0|0987654321"
 *                 administradores: ["auth0|0987654321"]
 *               estado: "aceptado"
 *               rol: "delantero"
 *               desde: "2023-01-01"
 *               hasta: "2023-12-31"
 *               origen: "equipo"
 *               solicitadoPor: "auth0|0987654321"
 *               creadoPor: "auth0|0987654321"
 *               fechaAceptacion: "2023-01-15T10:30:00.000Z"
 *               createdAt: "2023-01-10T08:15:00.000Z"
 *               updatedAt: "2023-01-15T10:30:00.000Z"
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor al obtener la relación
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/:id', validarObjectId, verificarToken, async (req, res) => {
  try {
    const { id } = req.params;

    const relacion = await JugadorEquipo.findById(id)
      .populate('jugador', 'nombre alias creadoPor administradores')
      .populate('equipo', 'nombre escudo creadoPor administradores')
      .lean();

    if (!relacion) {
      return res.status(404).json({ message: 'Relación no encontrada' });
    }

    res.status(200).json(relacion);
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener relación', error: error.message });
  }
});

/**
 * @swagger
 * /api/jugador-equipo/{id}:
 *   put:
 *     summary: Actualiza una relación jugador-equipo
 *     description: |
 *       Actualiza una relación existente entre un jugador y un equipo.
 *       Solo los administradores del jugador o del equipo pueden realizar esta acción.
 *       Para solicitudes pendientes, permite aceptar, rechazar o cancelar.
 *       Para relaciones activas, permite actualizar el rol, fechas y otros detalles.
 *       Requiere autenticación.
 *     tags: [JugadorEquipo]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID de la relación jugador-equipo a actualizar
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5a
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               estado:
 *                 type: string
 *                 enum: [pendiente, aceptado, rechazado, cancelado, baja]
 *                 description: Nuevo estado de la relación (opcional)
 *                 example: aceptado
 *               motivoRechazo:
 *                 type: string
 *                 description: Motivo del rechazo (requerido si estado es 'rechazado')
 *                 example: "Jugador no cumple con los requisitos"
 *               rol:
 *                 type: string
 *                 description: Rol del jugador en el equipo (opcional)
 *                 example: delantero
 *               desde:
 *                 type: string
 *                 format: date
 *                 description: Fecha de inicio del contrato (opcional)
 *                 example: 2023-01-01
 *               hasta:
 *                 type: string
 *                 format: date
 *                 description: Fecha de finalización del contrato (opcional)
 *                 example: 2023-12-31
 *     responses:
 *       200:
 *         description: Relación actualizada exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/JugadorEquipo'
 *             example:
 *               _id: 5f8d0f3b5d7a8e4c3c8d4f5a
 *               jugador: 5f8d0f3b5d7a8e4c3c8d4f5b
 *               equipo: 5f8d0f3b5d7a8e4c3c8d4f5c
 *               estado: "aceptado"
 *               rol: "entrenador"
 *               desde: "2023-01-01"
 *               hasta: "2023-12-31"
 *               origen: "equipo"
 *               solicitadoPor: "auth0|0987654321"
 *               creadoPor: "auth0|0987654321"
 *               fechaAceptacion: "2023-01-15T10:30:00.000Z"
 *               updatedAt: "2023-01-15T10:30:00.000Z"
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       409:
 *         description: Conflicto - No se puede realizar la operación solicitada
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       500:
 *         description: Error del servidor al actualizar la relación
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.put('/:id', verificarToken, cargarRolDesdeBD, esAdminEquipoOJugadorSolicitante, async (req, res) => {
  try {
    const { estado, motivoRechazo, rol: nuevoRol, foto, desde, hasta } = req.body;
    const relacion = req.relacion;
    const usuarioId = req.user.uid;
    const rol = req.user.rol;

    const estadoPrevio = relacion.estado;

    const validos = ['pendiente', 'aceptado', 'rechazado', 'cancelado', 'baja'];
    if (estado && !validos.includes(estado)) {
      return res.status(400).json({ message: 'Estado inválido' });
    }

    const fueEquipo = fueHechaPorEquipo(relacion, req.equipo);
    const esAdminEquipo = req.equipo?.creadoPor?.toString() === usuarioId || (req.equipo?.administradores || []).some((a) => String(a) === String(usuarioId)) || rol === 'admin';
    const esAdminJugador = req.jugador?.creadoPor?.toString() === usuarioId || (req.jugador?.administradores || []).some((a) => String(a) === String(usuarioId)) || rol === 'admin';

    // --- Cambios de estado si está pendiente
    if (estadoPrevio === 'pendiente') {
      if (estado === 'aceptado') {
        if ((fueEquipo && !esAdminJugador) || (!fueEquipo && !esAdminEquipo)) {
          return res.status(403).json({ message: 'No autorizado para aceptar solicitud' });
        }

        const yaActivo = await JugadorEquipo.findOne({
          jugador: relacion.jugador,
          equipo: relacion.equipo,
          estado: 'aceptado',
          _id: { $ne: relacion._id },
        });

        if (yaActivo) return res.status(400).json({ message: 'Ya hay un contrato activo entre jugador y equipo' });

        relacion.estado = 'aceptado';
        relacion.fechaAceptacion = new Date();
        await relacion.save();
        return res.status(200).json(relacion);
      }

      if (['rechazado', 'cancelado'].includes(estado)) {
        if (motivoRechazo) relacion.motivoRechazo = motivoRechazo;
        await relacion.save();
        await JugadorEquipo.findByIdAndDelete(relacion._id);
        return res.status(200).json({ message: 'Solicitud eliminada por rechazo o cancelación' });
      }
    }

    // --- Edición de contrato aceptado o finalizado
    if (['aceptado', 'baja'].includes(estadoPrevio)) {
      if (!esAdminEquipo && !esAdminJugador) {
        return res.status(403).json({ message: 'No autorizado para editar contrato' });
      }
      // Campos críticos (meta 'jugador-equipo-editar'): rol y fecha de inicio necesitan a las dos
      // partes; si no, van por solicitud. Terminar el contrato (hasta), foto y alias siguen siendo
      // unilaterales: cualquiera de las dos partes puede cortar la relación.
      const cambiaCritico = (nuevoRol !== undefined && nuevoRol !== relacion.rol)
        || (desde !== undefined && String(new Date(desde)) !== String(relacion.desde ? new Date(relacion.desde) : ''));
      if (cambiaCritico && !(esAdminEquipo && esAdminJugador)) {
        return res.status(403).json({
          message: 'Cambiar el rol o la fecha de inicio necesita el acuerdo de las dos partes: mandá una solicitud de edición del contrato.',
        });
      }

      if (nuevoRol !== undefined) relacion.rol = nuevoRol;
      if (foto !== undefined) relacion.foto = foto;
      if (desde !== undefined) relacion.desde = desde;
      if (hasta !== undefined) {
        relacion.hasta = hasta;
        // Si se pone una fecha de fin pasada, marcamos automáticamente como 'baja'
        if (hasta && new Date(hasta) < new Date()) {
          relacion.estado = 'baja';
        } else if (relacion.estado === 'baja' && (!hasta || new Date(hasta) >= new Date())) {
          // Si era baja y quitamos la fecha o ponemos una a futuro, vuelve a aceptado
          relacion.estado = 'aceptado';
        }
      }

      // Si el usuario envía explícitamente un estado válido (ej. 'baja' o 'aceptado')
      if (estado && ['aceptado', 'baja'].includes(estado)) {
        relacion.estado = estado;
      }

      await relacion.save();
      return res.status(200).json(relacion);
    }

    // --- Otros estados no editables
    return res.status(400).json({ message: 'No se puede editar esta relación en su estado actual' });

  } catch (error) {
    console.error('💥 ERROR en PUT /jugador-equipo/:id:', error);
    console.error('Stack trace:', error.stack);
    res.status(500).json({ message: 'Error al actualizar solicitud o contrato', error: error.message });
  }
});

/**
 * @swagger
 * /api/jugador-equipo/{id}:
 *   delete:
 *     summary: Elimina una relación jugador-equipo
 *     description: |
 *       Elimina permanentemente una relación entre un jugador y un equipo.
 *       Solo se pueden eliminar relaciones que no estén en estado 'aceptado'.
 *       Para relaciones activas, se debe usar el endpoint PUT para cambiar el estado a 'baja'.
 *       Solo los administradores del jugador o del equipo pueden realizar esta acción.
 *       Requiere autenticación.
 *     tags: [JugadorEquipo]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID de la relación jugador-equipo a eliminar
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5a
 *     responses:
 *       200:
 *         description: Relación eliminada exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   description: Mensaje de confirmación
 *                   example: Relación eliminada correctamente
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor al eliminar la relación
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.delete('/:id', validarObjectId, verificarToken, cargarRolDesdeBD, esAdminEquipoOJugadorSolicitante, async (req, res) => {
  try {
    const isAdmin = (req.user.rol || '').toLowerCase() === 'admin';
    const isExpired = req.relacion.hasta && new Date(req.relacion.hasta) < new Date();

    if (req.relacion.estado === 'aceptado' && !isExpired && !isAdmin) {
      return res.status(403).json({ message: 'No se puede eliminar un contrato activo. Marcar como finalizado.' });
    }

    await JugadorEquipo.findByIdAndDelete(req.relacion._id);
    res.status(200).json({ message: 'Relación eliminada correctamente' });
  } catch (error) {
    res.status(500).json({ message: 'Error al eliminar relación', error: error.message });
  }
});

// --- DIAGNOSTIC: Test middleware without making changes
router.put('/diagnostic/:id', verificarToken, cargarRolDesdeBD, esAdminEquipoOJugadorSolicitante, async (req, res) => {
  try {
    console.log('🔬 DIAGNOSTIC: Middleware passed successfully');
    console.log('👤 User:', req.user.uid, 'Role:', req.user.rol);
    console.log('📄 Relation:', req.relacion._id, 'Status:', req.relacion.estado);
    console.log('🏟️ Team:', req.equipo.nombre, 'ID:', req.equipo._id);
    console.log('👤 Player:', req.jugador.nombre, 'ID:', req.jugador._id);

    res.json({
      success: true,
      message: 'Diagnostic completed - middleware working',
      user: req.user.uid,
      relation: req.relacion.estado,
      team: req.equipo.nombre,
      player: req.jugador.nombre
    });
  } catch (error) {
    console.error('💥 ERROR in diagnostic:', error);
    res.status(500).json({ error: 'Diagnostic failed', details: error.message });
  }
});

export default router;
