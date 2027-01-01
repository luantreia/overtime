import express from 'express';
import mongoose from 'mongoose';
import SolicitudEdicion from '../models/SolicitudEdicion.js';
import { AuditoriaService } from '../services/auditoriaService.js';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../middleware/validacionObjectId.js';
// import validarDobleConfirmacion from '../utils/validarDobleConfirmacion.js'; // TODO: Implementar
import { tiposSolicitudMeta } from '../config/solicitudesMeta.js';
import { camposAltaFaltantes } from '../utils/camposAltaFaltantes.js';
import { aprobadoresDe, idsDeLaBandeja } from '../services/bandejaSolicitudes.js';
import { agregarContexto } from '../services/contextoSolicitudes.js';
import { explicarAprobacion } from '../utils/explicarAprobacion.js';
import { construirJugadorDesdeSolicitud, hayDuplicadoPendiente } from '../utils/vinculoJugadorCreacion.js';
import { adminsDelEquipo, avisarSinBloquear, crear as crearAviso, avisoDeInvitacion } from '../services/notificacionService.js';
import { appParaSolicitud, destinatariosPorApp, textoFichaTransferida, textoSolicitudPendiente, textoSolicitudResuelta } from '../utils/avisosPuros.js';
import { seleccionLote, seleccionCamposContrato, seleccionSegunAlcance } from '../utils/seleccionAprobacion.js';
import { apagarPorAdminPropio, avisarTraspaso } from '../services/gestionEquiposService.js';
import { obtenerAdminsParaSolicitud } from '../services/obtenerAdminsParaSolicitud.js';
import { esReclamo, limpiarMotivo, pasarFicha, tieneOtroDuenio } from '../utils/reclamosJugador.js';
import { avisarReclamoNuevo, escalarPorDesacuerdo, mandarMailReclamoResuelto, reclamosEnManosDeLaComunidad } from '../services/reclamosJugadorService.js';
import { hasCompetenciaPermission } from '../services/competenciaPermissionService.js';
import { reconocerEquipos } from '../services/reconocerEquiposService.js';
import { exigirConsentimiento, sumarAFaseInicial } from '../services/altaGuiadaService.js';
import JugadorEquipo from '../models/Jugador/JugadorEquipo.js';
import Jugador from '../models/Jugador/Jugador.js';
import EquipoCompetencia from '../models/Equipo/EquipoCompetencia.js';
import Equipo from '../models/Equipo/Equipo.js';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import JugadorTemporada from '../models/Jugador/JugadorTemporada.js';
import Temporada from '../models/Competencia/Temporada.js';
import Competencia from '../models/Competencia/Competencia.js';
import Organizacion from '../models/Organizacion.js';
import Sede from '../models/Sede/Sede.js';
import EstadisticasJugadorSet from '../models/Jugador/EstadisticasJugadorSet.js';
import EstadisticasJugadorPartido from '../models/Jugador/EstadisticasJugadorPartido.js';
import EstadisticasJugadorPartidoManual from '../models/Jugador/EstadisticasJugadorPartidoManual.js';
import EstadisticasEquipoPartido from '../models/Equipo/EstadisticasEquipoPartido.js';
import { normalizarVisibilidadObjetivo } from '../services/statsApprovalService.js';
import SetPartido from '../models/Partido/SetPartido.js';
import JugadorPartido from '../models/Jugador/JugadorPartido.js';
import { recalcularAgregadosDeJugadorPartido } from '../utils/estadisticasAggregator.js';
import Partido from '../models/Partido/Partido.js';
import TimerManager from '../services/TimerManager.js';
import { hasTeamPermission } from '../services/teamPermissionService.js';
import { hasMatchPermission } from '../services/matchPermissionService.js';
import PlanillaEquipo from '../models/Equipo/PlanillaEquipo.js';
import { aplicarPlanillaOficializada, recalcularMarcadorDelPartido } from '../services/planillaOficializacionService.js';
import { completarDuracionesEnSegundoPlano } from '../services/duracionesPartidoService.js';
import { fijarVideoPrincipal } from '../services/videoCatalogoService.js';
import { contratoSolapado, mensajeSolapamiento } from '../services/contratoEquipoService.js';
import Usuario from '../models/Usuario.js';
import { aplicarLista, avisoDeLista, ListaError } from '../services/listaBuenaFeService.js';
import { enviarMailOrganizacionAprobada } from '../services/mailService.js';

/** Mail al creador de una organización recién aprobada. No espera ni lanza: sólo loguea. */
function avisarOrganizacionAprobada(solicitud) {
  (async () => {
    const [usuario, org] = await Promise.all([
      Usuario.findById(solicitud.creadoPor).select('email nombre').lean(),
      Organizacion.findById(solicitud.entidad).select('nombre').lean(),
    ]);
    if (!usuario?.email || !org) return;
    await enviarMailOrganizacionAprobada({ to: usuario.email, nombre: usuario.nombre, organizacion: org.nombre });
  })().catch((e) => console.error('No se pudo avisar la organización aprobada', solicitud._id, e));
}

/**
 * @swagger
 * tags:
 *   name: Solicitudes de Edición
 *   description: Gestión de solicitudes de edición para cambios que requieren aprobación
 * 
 * components:
 *   schemas:
 *     SolicitudEdicion:
 *       type: object
 *       required:
 *         - tipo
 *         - datosPropuestos
 *         - creadoPor
 *       properties:
 *         _id:
 *           type: string
 *           description: ID único de la solicitud
 *         tipo:
 *           type: string
 *           enum: [resultadoPartido, resultadoSet, estadisticasJugadorPartido, estadisticasJugadorSet, 
 *                 estadisticasEquipoPartido, estadisticasEquipoSet, jugador-equipo-editar, 
 *                 jugador-equipo-crear, jugador-equipo-eliminar,
 *                 participacion-temporada-crear, participacion-temporada-actualizar, participacion-temporada-eliminar,
 *                 jugador-temporada-crear, jugador-temporada-actualizar, jugador-temporada-eliminar,
 *                 usuario-crear-jugador, usuario-crear-equipo, usuario-crear-organizacion,
 *                 usuario-solicitar-admin-jugador, usuario-solicitar-admin-equipo, usuario-solicitar-admin-organizacion,
 *                 contratoEquipoCompetencia]
 *           description: Tipo de solicitud
 *         entidad:
 *           type: string
 *           format: ObjectId
 *           description: ID de la entidad relacionada (opcional)
 *         datosPropuestos:
 *           type: object
 *           description: Datos propuestos para la edición
 *           example: {}
 *         estado:
 *           type: string
 *           enum: [pendiente, aceptado, rechazado, cancelado]
 *           default: pendiente
 *         aceptadoPor:
 *           type: array
 *           items:
 *             type: string
 *             format: ObjectId
 *             description: IDs de usuarios que han aprobado la solicitud
 *         requiereDobleConfirmacion:
 *           type: boolean
 *           default: false
 *         motivoRechazo:
 *           type: string
 *           description: Motivo del rechazo si es aplicable
 *         fechaAceptacion:
 *           type: string
 *           format: date-time
 *         fechaRechazo:
 *           type: string
 *           format: date-time
 *         creadoPor:
 *           type: string
 *           format: ObjectId
 *           description: ID del usuario que creó la solicitud
 *         aprobadoPor:
 *           type: string
 *           format: ObjectId
 *           description: ID del usuario que aprobó la solicitud
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 */

const router = express.Router();
const { Types } = mongoose;

/**
 * @swagger
 * /api/solicitudes-edicion:
 *   get:
 *     summary: Obtiene todas las solicitudes de edición con filtros opcionales
 *     tags: [Solicitudes de Edición]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: tipo
 *         schema:
 *           type: string
 *           enum: [resultadoPartido, resultadoSet, estadisticasJugadorPartido, 
 *                 estadisticasJugadorSet, estadisticasEquipoPartido, 
 *                 estadisticasEquipoSet, jugador-equipo-editar, 
 *                 jugador-equipo-crear, jugador-equipo-eliminar, participacion-temporada-crear, 
 *                 participacion-temporada-actualizar, participacion-temporada-eliminar, jugador-temporada-crear, 
 *                 jugador-temporada-actualizar, jugador-temporada-eliminar, usuario-crear-jugador, usuario-crear-equipo, 
 *                 usuario-crear-organizacion, usuario-solicitar-admin-jugador, usuario-solicitar-admin-equipo, usuario-solicitar-admin-organizacion,
 *                 contratoEquipoCompetencia]
 *         description: Filtro por tipo de solicitud
 *       - in: query
 *         name: estado
 *         schema:
 *           type: string
 *           enum: [pendiente, aceptado, rechazado, cancelado]
 *         description: Filtro por estado de la solicitud
 *       - in: query
 *         name: creadoPor
 *         schema:
 *           type: string
 *         description: Filtro por ID del usuario que creó la solicitud
 *       - in: query
 *         name: entidad
 *         schema:
 *           type: string
 *         description: Filtro por ID de la entidad relacionada
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *         description: Número de página
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *           default: 10
 *         description: Número de elementos por página
 *     responses:
 *       200:
 *         description: Lista de solicitudes de edición
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 solicitudes:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/SolicitudEdicion'
 *                 total:
 *                   type: integer
 *                   description: Total de solicitudes
 *                 page:
 *                   type: integer
 *                   description: Página actual
 *                 limit:
 *                   type: integer
 *                   description: Elementos por página
 *                 totalPages:
 *                   type: integer
 *                   description: Total de páginas
 */
/**
 * @swagger
 * /api/solicitudes-edicion:
 *   get:
 *     summary: Lista solicitudes de edición del usuario
 *     description: Obtiene todas las solicitudes de edición creadas por el usuario autenticado o que requieren su aprobación
 *     tags: [SolicitudesEdicion]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lista de solicitudes obtenida exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/SolicitudEdicion'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       500:
 *         description: Error al obtener solicitudes
 */
// Una solicitud para quien no es parte: sin el email de quien la mandó ni sus datos de contacto.
const sinDatosPersonales = (s) => {
  const { contacto: _contacto, ...datosPropuestos } = s.datosPropuestos ?? {};
  const creadoPor = s.creadoPor && typeof s.creadoPor === 'object'
    ? { _id: s.creadoPor._id, nombre: s.creadoPor.nombre }
    : s.creadoPor;
  return { ...s, creadoPor, datosPropuestos };
};
const esAutor = (s, uid) => String(s.creadoPor?._id ?? s.creadoPor) === String(uid);

router.get('/', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const { tipo, estado, creadoPor, entidad, scope, page = 1, limit = 10 } = req.query;
    const filtro = {
      ...(tipo ? { tipo } : {}),
      ...(estado ? { estado } : {}),
      ...(creadoPor ? { creadoPor } : {}),
      ...(entidad ? { entidad } : {}),
    };

    const uid = req.user?.uid;
    const esAdminGlobal = req.user?.rol === 'admin';

    if (scope === 'mine') filtro.creadoPor = uid;

    // A la bandeja de Overtime llegan sólo los reclamos de jugador que la comunidad no resolvió.
    if (esAdminGlobal && scope === 'aprobables' && (!tipo || esReclamo(tipo))) {
      const ajenos = await reclamosEnManosDeLaComunidad(uid);
      if (ajenos.length) filtro._id = { $nin: ajenos };
    }

    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 10;
    const skip = (pageNum - 1) * limitNum;

    // «Lo mío» no se puede pedir en la consulta: se resuelve antes de paginar (ver el servicio).
    const bandeja = !esAdminGlobal && (scope === 'related' || scope === 'aprobables')
      ? await idsDeLaBandeja({ filtro, uid, propias: scope === 'related' })
      : null;
    const enPagina = bandeja
      ? SolicitudEdicion.find({ _id: { $in: bandeja.slice(skip, skip + limitNum) } }).sort({ createdAt: -1, _id: -1 })
      : SolicitudEdicion.find(filtro).sort({ createdAt: -1 }).skip(skip).limit(limitNum);
    let solicitudes = await enPagina.populate('creadoPor', 'nombre email').lean();

    // ¿El usuario aprueba esta solicitud? Misma firma y forma de resultado que usan la
    // aprobación y la notificación: (tipo, entidad, datosPropuestos) → { all, grupos }.
    const esAprobador = async (s) => {
      const { all } = await obtenerAdminsParaSolicitud(s.tipo, s.entidad, s.datosPropuestos || {}, s);
      return all.some((adminId) => String(adminId) === String(uid));
    };

    // Los reclamos traen el motivo que escribió una persona: sólo los ven las partes.
    if (!esAdminGlobal && !bandeja) {
      const visibles = [];
      for (const s of solicitudes) {
        const ajeno = esReclamo(s.tipo) && String(s.creadoPor?._id ?? s.creadoPor) !== String(uid);
        if (!ajeno || (await esAprobador(s).catch(() => false))) visibles.push(esAutor(s, uid) ? s : sinDatosPersonales(s));
      }
      solicitudes = visibles;
    }

    // Si la persona la puede aprobar va en la fila: preguntarlo de a una eran 100 consultas por pantalla.
    if (bandeja || esAdminGlobal) {
      await Promise.all(solicitudes.filter((s) => s.estado === 'pendiente').map(async (s) => {
        const quienes = esAdminGlobal ? { grupos: {} } : await aprobadoresDe(s).catch(() => null);
        if (quienes) s.permiso = explicarAprobacion({ estado: s.estado, esAdminGlobal, uid, grupos: quienes.grupos });
      }));
    }

    const total = bandeja ? bandeja.length : await SolicitudEdicion.countDocuments(filtro);
    const totalPages = Math.ceil(total / limitNum);

    // Nombres de partido/set/equipo/jugador para que el detalle se entienda sin IDs. Es ayuda
    // para leer: si falla, la lista sale igual, sin contexto.
    try {
      await agregarContexto(solicitudes);
    } catch (e) {
      console.error('No se pudo armar el contexto de las solicitudes:', e.message);
    }

    res.status(200).json({
      solicitudes,
      total,
      page: pageNum,
      limit: limitNum,
      totalPages
    });
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener solicitudes', error: error.message });
  }
});

/**
 * @swagger
 * /api/solicitudes-edicion/opciones:
 *   get:
 *     summary: Tipos de solicitud disponibles para un contexto
 *     tags: [Solicitudes de Edición]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: contexto
 *         schema:
 *           type: string
 *           enum: [usuario, jugador, equipo, organizacion, competencia, temporada, fase, partido]
 *         required: true
 *       - in: query
 *         name: entidadId
 *         schema:
 *           type: string
 *           format: ObjectId
 *         required: false
 *     responses:
 *       200:
 *         description: Lista de tipos disponibles con metadatos
 */
/**
 * @swagger
 * /api/solicitudes-edicion/opciones:
 *   get:
 *     summary: Obtiene opciones para crear solicitudes
 *     description: Retorna las entidades y campos disponibles para crear solicitudes de edición
 *     tags: [SolicitudesEdicion]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Opciones obtenidas exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 entidades:
 *                   type: array
 *                   items:
 *                     type: string
 *                 camposPorEntidad:
 *                   type: object
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 */
router.get('/opciones', verificarToken, async (req, res) => {
  try {
    const { contexto, entidadId } = req.query;
    if (!contexto) return res.status(400).json({ message: 'contexto requerido' });

    // Mapa básico de tipos por contexto. Se puede refinar por permisos/entidad
    // Fuera de esta lista: contratoEquipoCompetencia, participacion-temporada-actualizar,
    // jugador-temporada-actualizar, resultadoPartido y estadisticasEquipoSet. No tienen rama en el
    // PUT de aprobación (caen en el else vacío): aprobarlos no cambiaba nada. Volver a sumarlos
    // recién cuando tengan implementación.
    const porContexto = {
      usuario: [
        'usuario-crear-jugador', 'usuario-crear-equipo',
      ],
      jugador: [
        'jugador-equipo-crear', 'jugador-equipo-eliminar', 'jugador-equipo-editar', 'usuario-solicitar-admin-jugador',
      ],
      equipo: [
        'jugador-equipo-crear', 'jugador-equipo-eliminar', 'jugador-equipo-editar',
        'participacion-temporada-crear', 'participacion-temporada-eliminar',
        'jugador-temporada-crear', 'jugador-temporada-eliminar',
        'usuario-solicitar-admin-equipo',
      ],
      organizacion: [
        'usuario-solicitar-admin-organizacion', 'sede-reclamar',
      ],
      sede: [
        'sede-reclamar',
      ],
      competencia: [
        'participacion-temporada-crear', 'participacion-temporada-eliminar',
        'jugador-temporada-crear', 'jugador-temporada-eliminar',
      ],
      temporada: [
        'participacion-temporada-crear', 'participacion-temporada-eliminar',
        'jugador-temporada-crear', 'jugador-temporada-eliminar',
      ],
      fase: [
        'editarPartidoCompetencia', 'resultadoSet', 'estadisticasJugadorPartido', 'estadisticasJugadorSet', 'estadisticasEquipoPartido'
      ],
      partido: [
        'editarPartidoCompetencia', 'resultadoSet', 'estadisticasJugadorPartido', 'estadisticasJugadorSet', 'estadisticasEquipoPartido'
      ],
    };

    let tipos = porContexto[contexto] || [];
    // Filtrar por los realmente definidos en meta (defensa)
    tipos = tipos.filter(t => !!tiposSolicitudMeta[t]);

    const resultado = tipos.map(t => ({
      tipo: t,
      meta: tiposSolicitudMeta[t],
    }));

    return res.json({ contexto, entidadId: entidadId || null, tiposDisponibles: resultado });
  } catch (error) {
    console.error('Error en GET /solicitudes-edicion/opciones:', error);
    res.status(500).json({ message: 'Error al obtener opciones', error: error.message });
  }
});

/**
 * @swagger
 * /api/solicitudes-edicion/{id}:
 *   get:
 *     summary: Obtiene una solicitud de edición por ID
 *     tags: [Solicitudes de Edición]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: ID de la solicitud
 *     responses:
 *       200:
 *         description: Solicitud encontrada
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SolicitudEdicion'
 *       404:
 *         description: Solicitud no encontrada
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 */
/**
 * @swagger
 * /api/solicitudes-edicion/{id}:
 *   get:
 *     summary: Obtiene una solicitud específica
 *     description: Retorna los detalles completos de una solicitud de edición por su ID
 *     tags: [SolicitudesEdicion]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID de la solicitud
 *     responses:
 *       200:
 *         description: Solicitud encontrada
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SolicitudEdicion'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       404:
 *         description: Solicitud no encontrada
 *       500:
 *         description: Error al obtener solicitud
 */
router.get('/:id', verificarToken, cargarRolDesdeBD, validarObjectId, async (req, res) => {
  try {
    const solicitud = await SolicitudEdicion.findById(req.params.id).lean();
    if (!solicitud) return res.status(404).json({ message: 'Solicitud no encontrada' });

    const { uid, rol } = req.user;
    if (rol === 'admin' || esAutor(solicitud, uid)) return res.status(200).json(solicitud);
    const { all } = await obtenerAdminsParaSolicitud(
      solicitud.tipo, solicitud.entidad, solicitud.datosPropuestos || {}, solicitud,
    ).catch(() => ({ all: [] }));
    if (all.some((id) => String(id) === String(uid))) return res.status(200).json(solicitud);
    // Los reclamos traen el motivo que escribió una persona: sólo los ven las partes.
    if (esReclamo(solicitud.tipo)) return res.status(404).json({ message: 'Solicitud no encontrada' });
    res.status(200).json(sinDatosPersonales(solicitud));
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener solicitud', error: error.message });
  }
});

/**
 * @swagger
 * /api/solicitudes-edicion/{id}/aprobadores:
 *   get:
 *     summary: Obtiene los usuarios que pueden aprobar una solicitud específica
 *     tags: [Solicitudes de Edición]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: ID de la solicitud
 *     responses:
 *       200:
 *         description: Lista de usuarios que pueden aprobar la solicitud
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 aprobadores:
 *                   type: object
 *                   properties:
 *                     administradores:
 *                       type: array
 *                       items:
 *                         type: string
 *                         format: ObjectId
 *                         description: IDs de administradores
 *                     organizacion:
 *                       type: array
 *                       items:
 *                         type: string
 *                         format: ObjectId
 *                         description: IDs de administradores de organización
 *                     global:
 *                       type: array
 *                       items:
 *                         type: string
 *                         format: ObjectId
 *                         description: IDs de administradores globales
 *                 puedeAprobar:
 *                   type: boolean
 *                   description: Si el usuario actual puede aprobar la solicitud
 *       404:
 *         description: Solicitud no encontrada
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       500:
 *         description: Error al obtener los aprobadores
 */
router.get('/:id/aprobadores', verificarToken, cargarRolDesdeBD, validarObjectId, async (req, res) => {
  try {
    const solicitud = await SolicitudEdicion.findById(req.params.id);
    if (!solicitud) return res.status(404).json({ message: 'Solicitud no encontrada' });

    // Obtener los administradores que pueden aprobar esta solicitud
    const aprobadoresResult = await obtenerAdminsParaSolicitud(solicitud.tipo, solicitud.entidad, solicitud.datosPropuestos, solicitud);
    const aprobadores = aprobadoresResult.grupos || {};

    // Misma regla que el PUT de aprobación: el admin global siempre puede.
    const { puedeAprobar, motivo } = explicarAprobacion({
      estado: solicitud.estado,
      esAdminGlobal: req.user.rol === 'admin',
      uid: req.user.uid,
      grupos: aprobadores,
    });

    res.status(200).json({
      aprobadores,
      puedeAprobar,
      motivo,
    });
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener aprobadores', error: error.message });
  }
});

/**
 * @swagger
 * /api/solicitudes-edicion:
 *   post:
 *     summary: Crea una nueva solicitud de edición
 *     tags: [Solicitudes de Edición]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - tipo
 *               - datosPropuestos
 *             properties:
 *               tipo:
 *                 type: string
 *                 enum: [resultadoPartido, resultadoSet, estadisticasJugadorPartido, 
 *                       estadisticasJugadorSet, estadisticasEquipoPartido, 
 *                       estadisticasEquipoSet, jugador-equipo-editar, 
 *                       jugador-equipo-crear, jugador-equipo-eliminar, participacion-temporada-crear, 
 *                       participacion-temporada-actualizar, participacion-temporada-eliminar, jugador-temporada-crear, 
 *                       jugador-temporada-actualizar, jugador-temporada-eliminar, usuario-crear-jugador, usuario-crear-equipo, 
  *                       usuario-crear-organizacion, usuario-solicitar-admin-jugador, usuario-solicitar-admin-equipo, usuario-solicitar-admin-organizacion,
  *                       contratoEquipoCompetencia]
 *                 description: Tipo de solicitud
 *               entidad:
 *                 type: string
 *                 format: ObjectId
 *                 description: ID de la entidad relacionada (opcional)
 *               datosPropuestos:
 *                 type: object
 *                 description: Datos propuestos para la edición
 *     responses:
 *       201:
 *         description: Solicitud creada exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SolicitudEdicion'
 *       400:
 *         description: Faltan campos requeridos o tipo de solicitud no válido
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       500:
 *         description: Error al crear la solicitud
 */
router.post('/', verificarToken, async (req, res) => {
  try {
    const { tipo, datosPropuestos } = req.body;
    let { entidad } = req.body;
    const creadoPor = req.user.uid;

    console.log('POST /solicitudes-edicion - Datos recibidos:', { tipo, entidad, creadoPor } /* sin datosPropuestos: puede traer mails y teléfonos */);

    if (!creadoPor) {
      return res.status(401).json({ message: 'Usuario no identificado' });
    }

    if (!tipo || !datosPropuestos) {
      return res.status(400).json({ message: 'Faltan campos requeridos: tipo y datosPropuestos' });
    }

    const tiposPermitidos = Object.keys(tiposSolicitudMeta);

    if (!tiposPermitidos.includes(tipo)) {
      return res.status(400).json({ message: `Tipo de solicitud no válido: ${tipo}` });
    }
    if (tiposSolicitudMeta[tipo]?.sinAplicacion) {
      return res.status(501).json({ message: `El tipo ${tipo} todavía no se puede aplicar: no se aceptan solicitudes nuevas de este tipo` });
    }

    // Validar estructura de datosPropuestos según el tipo
    const faltantesAlta = camposAltaFaltantes(tipo, datosPropuestos);
    if (faltantesAlta.length > 0) {
      return res.status(400).json({ message: `Faltan datos para la solicitud: ${faltantesAlta.join(', ')}` });
    }
    // Ya no se pide: se crea con POST /api/organizaciones. Las que quedaron pendientes se siguen resolviendo.
    if (tipo === 'usuario-crear-organizacion') {
      return res.status(409).json({ message: 'Ya no hace falta pedirla: creá tu organización desde el panel de organizaciones.' });
    }
    if (tipo === 'jugador-temporada-crear' && datosPropuestos.jugadorEquipoIds) {
      return res.status(400).json({ message: 'Para mandar una lista completa usá POST /api/jugador-temporada/lote' });
    }
    if (tipo === 'jugador-equipo-crear' && !datosPropuestos.jugadorId) {
      return res.status(400).json({ message: 'jugadorId requerido para solicitudes de creación' });
    }
    if (tipo === 'jugador-equipo-eliminar' && !datosPropuestos.contratoId) {
      return res.status(400).json({ message: 'contratoId requerido para solicitudes de eliminación' });
    }
    if (tipo === 'jugador-equipo-editar' && !entidad) {
      return res.status(400).json({ message: 'entidad (contratoId) requerida para solicitudes de edición' });
    }
    if (tipo === 'editarPartidoVideo') {
      if (!entidad) {
        return res.status(400).json({ message: 'entidad (el id del partido) es requerida' });
      }
      if (!datosPropuestos.videoUrl || !datosPropuestos.videoUrl.trim()) {
        return res.status(400).json({ message: 'videoUrl requerido para solicitudes de video' });
      }
    }

    // Reclamar una ficha tiene su propia ruta, con sus validaciones.
    if (tipo === 'jugador-claim') {
      return res.status(400).json({ message: 'Para reclamar un jugador usá POST /api/jugadores/:id/claim' });
    }
    if (tipo === 'usuario-solicitar-admin-jugador') {
      entidad = entidad || datosPropuestos.jugadorId;
      const ficha = mongoose.isValidObjectId(entidad)
        ? await Jugador.findById(entidad).select('administradores creadoPor userId').lean()
        : null;
      if (!ficha) return res.status(404).json({ message: 'Jugador no encontrado' });
      const yaAdministra = [ficha.userId, ficha.creadoPor, ...(ficha.administradores ?? [])]
        .some((id) => String(id ?? '') === String(creadoPor));
      if (yaAdministra) return res.status(400).json({ message: 'Ya administrás este jugador' });
      datosPropuestos.motivo = limpiarMotivo(datosPropuestos.motivo);
    }

    // Evitar solicitudes duplicadas pendientes del mismo usuario para la misma entidad y tipo
    const tiposConAntiDuplicado = [
      'usuario-solicitar-admin-equipo',
      'usuario-solicitar-admin-organizacion',
      'usuario-solicitar-admin-jugador',
      'jugador-claim',
      'sede-reclamar',
    ];

    // Reclamo de sede: quien lo pide tiene que administrar el equipo u organización para el que
    // reclama, y la sede no puede ser ya de ese mismo dueño.
    if (tipo === 'sede-reclamar') {
      if (!entidad) return res.status(400).json({ message: 'entidad (el id de la sede) es requerida' });
      const { reclamaPara, equipoId, organizacionId } = datosPropuestos;
      if (!['equipo', 'organizacion'].includes(reclamaPara)) {
        return res.status(400).json({ message: "reclamaPara debe ser 'equipo' u 'organizacion'" });
      }
      const sede = await Sede.findById(entidad).select('equipo organizacion').lean();
      if (!sede) return res.status(404).json({ message: 'Sede no encontrada' });
      const duenioId = reclamaPara === 'equipo' ? equipoId : organizacionId;
      if (!duenioId) {
        return res.status(400).json({ message: reclamaPara === 'equipo' ? 'equipoId requerido' : 'organizacionId requerido' });
      }
      const Modelo = reclamaPara === 'equipo' ? Equipo : Organizacion;
      const duenio = await Modelo.findById(duenioId).select('administradores creadoPor').lean();
      if (!duenio) return res.status(404).json({ message: reclamaPara === 'equipo' ? 'Equipo no encontrado' : 'Organización no encontrada' });
      const administra =
        req.user?.rol === 'admin' ||
        String(duenio.creadoPor) === String(creadoPor) ||
        (duenio.administradores || []).some((a) => String(a) === String(creadoPor));
      if (!administra) {
        return res.status(403).json({ message: `Tenés que administrar ${reclamaPara === 'equipo' ? 'el equipo' : 'la organización'} para reclamar la sede a su nombre.` });
      }
      if (String(sede[reclamaPara] ?? '') === String(duenioId)) {
        return res.status(409).json({ message: 'La sede ya es de ese dueño.' });
      }
    }

    if (tiposConAntiDuplicado.includes(tipo) && entidad) {
      const existente = await SolicitudEdicion.findOne({
        tipo,
        entidad,
        creadoPor,
        estado: 'pendiente',
      });
      if (existente) {
        return res.status(409).json({ message: 'Ya tenés una solicitud pendiente de este tipo para esta entidad.' });
      }
    }

    // 'usuario-crear-jugador' no tiene entidad todavía (la ficha se crea al aprobar), así que el
    // chequeo de arriba no lo alcanza. Se compara por nombre entre las pendientes del mismo creador.
    if (tipo === 'usuario-crear-jugador') {
      const pendientes = await SolicitudEdicion.find({ tipo, creadoPor, estado: 'pendiente' })
        .select('datosPropuestos.nombre')
        .lean();
      if (hayDuplicadoPendiente(pendientes, datosPropuestos.nombre)) {
        return res.status(409).json({ message: 'Ya tenés una solicitud pendiente para crear un jugador con ese nombre.' });
      }
    }

    // Propuesta de estadísticas: validar la forma y que quien propone tenga algo
    // que ver con el partido. Sin esto, cualquier usuario con sesión podría dejar
    // una propuesta esperando sobre cualquier partido.
    const esPropuestaDeStats = ['estadisticas-set-propuesta', 'estadisticas-partido-propuesta'].includes(tipo);
    if (esPropuestaDeStats) {
      if (!entidad) {
        return res.status(400).json({ message: 'entidad (el id del partido) es requerida' });
      }

      if (tipo === 'estadisticas-set-propuesta') {
        if (!datosPropuestos.setId) {
          return res.status(400).json({ message: 'setId es requerido' });
        }
        const filasLocal = Array.isArray(datosPropuestos.estadisticasLocal) ? datosPropuestos.estadisticasLocal : [];
        const filasVisitante = Array.isArray(datosPropuestos.estadisticasVisitante) ? datosPropuestos.estadisticasVisitante : [];
        if (filasLocal.length === 0 && filasVisitante.length === 0) {
          return res.status(400).json({ message: 'La propuesta no incluye ninguna estadística' });
        }
      } else {
        const filas = Array.isArray(datosPropuestos.estadisticas) ? datosPropuestos.estadisticas : [];
        if (filas.length === 0) {
          return res.status(400).json({ message: 'La propuesta no incluye ninguna estadística' });
        }
      }

      const partido = await Partido.findById(entidad).select('equipoLocal equipoVisitante competencia').lean();
      if (!partido) {
        return res.status(404).json({ message: 'Partido no encontrado' });
      }
      if (!partido.competencia) {
        return res.status(400).json({
          message: 'En un amistoso las estadísticas se cargan directo, no hace falta una propuesta.',
        });
      }

      const equiposDelPartido = [partido.equipoLocal, partido.equipoVisitante].filter(Boolean);
      let puedeProponer = await hasMatchPermission({
        partidoId: entidad,
        usuarioId: creadoPor,
        rolGlobal: req.user?.rol,
        permission: 'match.stats',
      });

      if (!puedeProponer) {
        for (const equipoId of equiposDelPartido) {
          const puede = await hasTeamPermission({
            equipoId: String(equipoId),
            usuarioId: creadoPor,
            rolGlobal: req.user?.rol,
            permission: 'stats.capture',
          });
          if (puede) {
            puedeProponer = true;
            break;
          }
        }
      }

      if (!puedeProponer) {
        return res.status(403).json({
          message: 'Necesitás poder capturar estadísticas de alguno de los equipos del partido',
        });
      }
    }

    // Oficializar una planilla la trae al registro oficial: solo puede pedirlo quien
    // captura para el equipo dueño de esa planilla. El camino normal es
    // POST /api/planillas-equipo/:id/solicitar-oficializacion, que además deja la
    // planilla en 'pendiente_oficializacion'; esto cubre a quien llegue por acá.
    if (tipo === 'planilla-equipo-oficializacion') {
      if (!entidad) {
        return res.status(400).json({ message: 'entidad (el id de la planilla) es requerida' });
      }

      const planilla = await PlanillaEquipo.findById(entidad).select('equipo estado').lean();
      if (!planilla) {
        return res.status(404).json({ message: 'Planilla no encontrada' });
      }
      if (planilla.estado === 'oficializada') {
        return res.status(409).json({ message: 'La planilla ya fue oficializada' });
      }

      const puede = await hasTeamPermission({
        equipoId: String(planilla.equipo),
        usuarioId: creadoPor,
        rolGlobal: req.user?.rol,
        permission: 'stats.capture',
      });

      if (!puede) {
        return res.status(403).json({
          message: 'Necesitás poder capturar estadísticas del equipo dueño de la planilla',
        });
      }
    }

    // Para equipos: rechazar si ya tiene suficientes admins
    const MAX_ADMINS_EQUIPO = 3;
    if (tipo === 'usuario-solicitar-admin-equipo' && entidad) {
      const equipo = await Equipo.findById(entidad).select('administradores creadoPor').lean();
      if (equipo) {
        const totalAdmins = new Set([
          ...(equipo.administradores || []).map(id => id.toString()),
          equipo.creadoPor?.toString(),
        ].filter(Boolean)).size;
        if (totalAdmins >= MAX_ADMINS_EQUIPO) {
          return res.status(400).json({ message: 'Este equipo ya tiene suficientes administradores.' });
        }
      }
    }

    const solicitud = new SolicitudEdicion({
      tipo,
      entidad: entidad || null,
      datosPropuestos,
      creadoPor,
    });

    console.log('Guardando solicitud:', solicitud);

    const savedSolicitud = await solicitud.save();
    console.log('Solicitud guardada exitosamente:', savedSolicitud);

    // Avisa a quienes tienen que aprobarla. Va en segundo plano: no demora ni rompe la respuesta.
    if (esReclamo(tipo)) avisarReclamoNuevo(savedSolicitud);
    else avisarSinBloquear(async () => {
      const { grupos } = await obtenerAdminsParaSolicitud(tipo, entidad, datosPropuestos);
      const conNombres = savedSolicitud.toObject();
      await agregarContexto([conNombres]).catch(() => {}); // Sin nombres el aviso sale igual.
      for (const [app, uids] of Object.entries(destinatariosPorApp(tipo, grupos))) {
        await crearAviso(uids, {
          tipo: 'solicitud-pendiente',
          ...textoSolicitudPendiente(tipo, conNombres.contexto),
          link: '/notificaciones',
          app,
          entidad: 'solicitud',
          entidadId: savedSolicitud._id,
          excluir: [creadoPor],
        });
      }
    });
    res.status(201).json(savedSolicitud);
  } catch (error) {
    console.error('Error completo al crear solicitud:', error);
    res.status(500).json({ message: 'Error al crear solicitud', error: error.message });
  }
});


/**
 * @swagger
 * /api/solicitudes-edicion/{id}:
 *   put:
 *     summary: Actualiza una solicitud de edición (aprobar/rechazar)
 *     tags: [Solicitudes de Edición]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: ID de la solicitud a actualizar
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - estado
 *             properties:
 *               estado:
 *                 type: string
 *                 enum: [aceptado, rechazado]
 *                 description: Nuevo estado de la solicitud
 *               motivoRechazo:
 *                 type: string
 *                 description: Motivo del rechazo (requerido si estado es 'rechazado')
 *               datosPropuestos:
 *                 type: object
 *                 description: Datos propuestos actualizados (opcional)
 *     responses:
 *       200:
 *         description: Solicitud actualizada exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SolicitudEdicion'
 *       400:
 *         description: Estado inválido o solicitud ya procesada
 *       403:
 *         description: No autorizado para gestionar esta solicitud
 *       404:
 *         description: Solicitud no encontrada
 *       500:
 *         description: Error al actualizar la solicitud
 */
/**
 * @swagger
 * /api/solicitudes-edicion/{id}:
 *   put:
 *     summary: Aprueba o rechaza una solicitud
 *     description: Permite a un administrador aprobar o rechazar una solicitud de edición pendiente
 *     tags: [SolicitudesEdicion]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID de la solicitud
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - estado
 *             properties:
 *               estado:
 *                 type: string
 *                 enum: [aprobada, rechazada]
 *                 description: Nueva estado de la solicitud
 *               motivoRechazo:
 *                 type: string
 *                 description: Motivo del rechazo (requerido si estado=rechazada)
 *     responses:
 *       200:
 *         description: Solicitud actualizada exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SolicitudEdicion'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         description: No autorizado para aprobar esta solicitud
 *       404:
 *         description: Solicitud no encontrada
 *       500:
 *         description: Error al procesar solicitud
 */
router.put('/:id', verificarToken, cargarRolDesdeBD, validarObjectId, async (req, res) => {
  try {
    // `seleccion`: aprobación parcial (utils/seleccionAprobacion.js). Sólo aplica al aprobar
    // y sólo en planilla, lote de stats y edición de contrato; en el resto se ignora.
    const { estado, motivoRechazo, datosPropuestos, seleccion } = req.body;
    const uid = req.user.uid;

    console.log('PUT /solicitudes-edicion/:id - Request:', {
      id: req.params.id,
      estado,
      motivoRechazo,
      datosPropuestos,
      uid
    });

    const solicitud = await SolicitudEdicion.findById(req.params.id);
    if (!solicitud) {
      console.log('Solicitud no encontrada:', req.params.id);
      return res.status(404).json({ message: 'Solicitud no encontrada' });
    }

    console.log('Solicitud encontrada:', {
      id: solicitud._id,
      tipo: solicitud.tipo,
      estado: solicitud.estado,
      entidad: solicitud.entidad,
      creadoPor: solicitud.creadoPor
    });

    if (solicitud.estado !== 'pendiente') {
      console.log('Solicitud ya procesada:', solicitud.estado);
      return res.status(400).json({ message: 'Solicitud ya procesada' });
    }

    // Obtener admins responsables usando el servicio centralizado
    console.log('Determinando admins para solicitud tipo:', solicitud.tipo);

    const { grupos, all: allAdmins } = await obtenerAdminsParaSolicitud(solicitud.tipo, solicitud.entidad, solicitud.datosPropuestos, solicitud);
    let admins = allAdmins; // Por defecto, todos los involucrados

    const resolverAprobadores = (creador, adminsA, adminsB) => {
      const esA = adminsA.includes(creador);
      const esB = adminsB.includes(creador);
      // Lógica cruzada: Si crea A, aprueba B. Si crea B, aprueba A.
      if (esA && !esB) return adminsB;
      if (esB && !esA) return adminsA;
      // Si es ambos o ninguno, por defecto la autoridad B (generalmente la entidad destino o superior)
      return adminsB;
    };

    if (solicitud.tipo.startsWith('jugador-equipo-')) {
      // 1. Fichajes (Jugador <-> Equipo)
      admins = (grupos.equipo?.length || grupos.jugador?.length)
        ? resolverAprobadores(solicitud.creadoPor?.toString(), grupos.equipo || [], grupos.jugador || [])
        : (grupos.global || []); // equipo y jugador huérfanos: fallback a admins globales

    } else if (solicitud.tipo.startsWith('participacion-temporada-')) {
      // 2. Torneos (Equipo <-> Competencia)
      // Quien organiza puede no figurar en la competencia (es admin de la organización): si invita
      // un equipo, tiene que aceptar el equipo y no la propia liga.
      const creador = solicitud.creadoPor?.toString();
      const { equipoId, temporadaId } = solicitud.datosPropuestos ?? {};
      const invitaLaOrganizacion = solicitud.tipo === 'participacion-temporada-crear' && equipoId && temporadaId
        && grupos.equipo?.length && !grupos.equipo.includes(creador) && !grupos.competencia?.includes(creador)
        && await hasCompetenciaPermission({
          competenciaId: String((await Temporada.findById(temporadaId).select('competencia').lean())?.competencia ?? ''),
          usuarioId: creador,
          permission: 'teams.manage',
        });
      if (invitaLaOrganizacion) admins = grupos.equipo;
      else admins = (grupos.equipo?.length || grupos.competencia?.length)
        ? resolverAprobadores(solicitud.creadoPor?.toString(), grupos.equipo || [], grupos.competencia || [])
        : (grupos.global || []); // equipo y competencia huérfanos: fallback a admins globales

    } else if (solicitud.tipo.startsWith('jugador-temporada-')) {
      // 3. Listas de Buena Fe (Equipo <-> Competencia)
      admins = (grupos.equipo?.length || grupos.competencia?.length)
        ? resolverAprobadores(solicitud.creadoPor?.toString(), grupos.equipo || [], grupos.competencia || [])
        : (grupos.global || []); // equipo y competencia huérfanos: fallback a admins globales

    } else if (solicitud.tipo.startsWith('usuario-crear-')) {
        // Requiere admin del sistema
        if (req.user.rol !== 'admin') {
          return res.status(403).json({ message: 'Solo admin puede gestionar estas solicitudes' });
        }
        admins = [uid];
      }

    // Autorización: sólo aprobadores (o admin global) pueden gestionar la solicitud
    console.log('Verificando autorización:', {
      admins: admins.map(id => id?.toString?.() || id),
      uid,
      userRol: req.user.rol,
      isAdmin: req.user.rol === 'admin',
      solicitudId: solicitud._id,
      solicitudTipo: solicitud.tipo,
      solicitudEntidad: solicitud.entidad
    });

    if (!admins.map(id => id?.toString?.() || id).includes(uid) && req.user.rol !== 'admin') {
      console.log('Usuario no autorizado - detalles:', {
        uid,
        admins,
        userRol: req.user.rol,
        solicitudCreadoPor: solicitud.creadoPor
      });
      return res.status(403).json({ message: 'No autorizado para gestionar esta solicitud' });
    }

    // Nadie aprueba su propia solicitud (salvo el admin global). Si el creador era el único
    // aprobador, la solicitud pasa a los admins globales en vez de quedar trabada.
    if (estado === 'aceptado' && String(solicitud.creadoPor || '') === uid && req.user.rol !== 'admin') {
      return res.status(403).json({ message: 'No podés aprobar una solicitud que creaste vos. La tiene que aprobar la otra parte o un administrador.' });
    }

    // El pedido pudo venir de una cuenta ajena al equipo: en una organización nueva no alcanza con que
    // lo apruebe la propia organización.
    if (estado === 'aceptado' && solicitud.tipo === 'participacion-temporada-crear') {
      const { equipoId, equipo, temporadaId, temporada } = solicitud.datosPropuestos ?? {};
      const delEquipo = (grupos.equipo ?? []).map(String);
      if (!delEquipo.includes(uid) && !delEquipo.includes(String(solicitud.creadoPor))) {
        const { competencia } = (await Temporada.findById(temporadaId ?? temporada).select('competencia').lean()) ?? {};
        try {
          await exigirConsentimiento({ competenciaId: competencia, equipos: [equipoId ?? equipo], uid, rol: req.user.rol });
        } catch (error) {
          if (error.status) return res.status(error.status).json({ message: error.message });
          throw error;
        }
      }
    }

    console.log('Usuario autorizado, procesando solicitud con estado:', estado);

    // Disputa de una ficha: el "no" del dueño actual no la cierra, la pasa a los admins de Overtime.
    if (estado === 'rechazado' && solicitud.tipo === 'jugador-claim' && req.user.rol !== 'admin') {
      const ficha = await Jugador.findById(solicitud.entidad).select('userId').lean();
      if (tieneOtroDuenio(ficha, solicitud.creadoPor)) {
        const escalada = await escalarPorDesacuerdo(solicitud, limpiarMotivo(motivoRechazo), uid);
        if (!escalada) {
          return res.status(409).json({ message: 'Ya respondiste. Ahora lo decide un administrador de Overtime.' });
        }
        // Mismo formato que la lista, para que la pantalla muestre enseguida que quedó en revisión.
        const paraVer = escalada.toObject();
        await agregarContexto([paraVer]).catch(() => {});
        return res.status(200).json(paraVer);
      }
    }

    const esSolicitudPublicacionStats = [
      'estadisticasJugadorSet',
      'estadisticasJugadorPartido',
      'estadisticasEquipoPartido',
    ].includes(solicitud.tipo);

    if (estado === 'rechazado') {
      solicitud.estado = 'rechazado';
      solicitud.motivoRechazo = motivoRechazo;
      solicitud.fechaRechazo = new Date();

      if (esSolicitudPublicacionStats && solicitud.entidad) {
        const rechazoPayload = {
          estadoPublicacion: 'rechazada',
          solicitudPublicacion: solicitud._id,
        };

        // Marcar la fila como rechazada no alcanzaba: los agregados ya la habían
        // sumado, y nada los volvía a calcular. El aporte del dato rechazado
        // quedaba dentro de los totales para siempre.
        if (solicitud.tipo === 'estadisticasJugadorSet') {
          const stat = await EstadisticasJugadorSet.findByIdAndUpdate(
            solicitud.entidad,
            rechazoPayload,
            { new: true },
          );
          if (stat?.jugadorPartido) {
            await recalcularAgregadosDeJugadorPartido(stat.jugadorPartido, uid);
          }
        } else if (solicitud.tipo === 'estadisticasJugadorPartido') {
          const stat = await EstadisticasJugadorPartido.findByIdAndUpdate(
            solicitud.entidad,
            rechazoPayload,
            { new: true },
          );
          await EstadisticasJugadorPartidoManual.findByIdAndUpdate(solicitud.entidad, rechazoPayload);
          if (stat?.jugadorPartido) {
            await recalcularAgregadosDeJugadorPartido(stat.jugadorPartido, uid);
          }
        } else if (solicitud.tipo === 'estadisticasEquipoPartido') {
          await EstadisticasEquipoPartido.findByIdAndUpdate(solicitud.entidad, rechazoPayload);
        }
      }

      // Lote rechazado: mismo criterio que el tipo por fila, sobre todas las filas
      // del set. Los agregados se rehacen porque ya habían sumado estos números.
      if (solicitud.tipo === 'estadisticasJugadorSet-lote' && solicitud.entidad) {
        const statIds = Array.isArray(solicitud.datosPropuestos?.statIds)
          ? solicitud.datosPropuestos.statIds
          : [];

        if (statIds.length) {
          const stats = await EstadisticasJugadorSet.find({
            _id: { $in: statIds },
            set: solicitud.entidad,
          }).select('jugadorPartido').lean();

          await EstadisticasJugadorSet.updateMany(
            { _id: { $in: statIds }, set: solicitud.entidad },
            { estadoPublicacion: 'rechazada', solicitudPublicacion: solicitud._id },
          );

          const jugadorPartidos = new Set(
            stats.map((s) => s.jugadorPartido).filter(Boolean).map(String),
          );
          for (const jugadorPartidoId of jugadorPartidos) {
            await recalcularAgregadosDeJugadorPartido(jugadorPartidoId, uid);
          }
        }
      }

      // Planilla rechazada: vuelve a manos del equipo, que puede corregirla y volver
      // a pedirla. No hay agregados que rehacer porque nunca se escribió nada oficial.
      if (solicitud.tipo === 'planilla-equipo-oficializacion' && solicitud.entidad) {
        await PlanillaEquipo.findByIdAndUpdate(solicitud.entidad, { estado: 'rechazada' });
      }
      // Podríamos guardar quién rechazó si agregamos el campo al esquema, por ahora solo fecha y motivo.
    } else if (estado === 'aceptado' && tiposSolicitudMeta[solicitud.tipo]?.sinAplicacion) {
      // Pendientes viejas de un tipo sin rama de aplicación: aprobarlas no haría nada.
      return res.status(501).json({ message: `El tipo ${solicitud.tipo} todavía no se puede aplicar. Rechazala o resolvela a mano.` });
    } else if (estado === 'aceptado') {
      const requiereDobleConfirmacion = tiposSolicitudMeta[solicitud.tipo]?.requiereDobleConfirmacion ?? false;

      // Determinar número mínimo de aprobaciones necesarias.
      // Preferir 2 cuando se requiere doble confirmación, pero no más que el número de admins determinados.
      const meta = tiposSolicitudMeta[solicitud.tipo] || {};
      const aprobadoresDisponibles = Array.isArray(admins) ? admins.length : 0;
      const aprobacionesNecesarias = requiereDobleConfirmacion ? Math.min(2, Math.max(1, aprobadoresDisponibles)) : 1;

      // Aprobación atómica. Antes era leer "estado === pendiente" y después escribir: dos
      // aprobaciones simultáneas aplicaban los cambios dos veces, y dos push concurrentes a
      // aceptadoPor podían perder una aprobación.
      //  - La aprobación parcial (doble confirmación) se suma con $addToSet atómico.
      //  - La que FINALIZA reclama la solicitud seteando fechaAceptacion sólo si seguía vacía:
      //    si otra request ya la reclamó, ésta recibe 409 y no aplica nada.
      let finaliza = true;
      if (requiereDobleConfirmacion) {
        const tras = await SolicitudEdicion.findOneAndUpdate(
          { _id: solicitud._id, estado: 'pendiente' },
          { $addToSet: { aceptadoPor: uid } },
          { new: true },
        ).select('aceptadoPor').lean();
        if (!tras) return res.status(409).json({ message: 'La solicitud ya fue procesada' });
        solicitud.aceptadoPor = tras.aceptadoPor;
        finaliza = tras.aceptadoPor.length >= aprobacionesNecesarias;
      }

      if (finaliza) {
        const ahora = new Date();
        const reclamo = await SolicitudEdicion.updateOne(
          { _id: solicitud._id, estado: 'pendiente', fechaAceptacion: null },
          { $set: { fechaAceptacion: ahora } },
        );
        if (reclamo.modifiedCount === 0) {
          return res.status(409).json({ message: 'La solicitud ya está siendo procesada o fue procesada' });
        }
        solicitud.estado = 'aceptado';
        solicitud.fechaAceptacion = ahora;
        solicitud.aprobadoPor = uid; // último que aprobó
      } else {
        // Aprobación parcial (falta la segunda confirmación): queda registrada y NO se aplica
        // nada todavía. Antes seguía de largo y aplicaba los cambios con la primera aprobación
        // (y otra vez con la segunda).
        solicitud.estado = 'pendiente';
        return res.status(200).json(solicitud);
      }

      // Actualizar datosPropuestos si vienen
      // Una inscripción se aprueba tal como se pidió: quien la acepta no puede cambiarle el equipo ni la liga.
      if (datosPropuestos && solicitud.tipo !== 'participacion-temporada-crear') {
        solicitud.datosPropuestos = datosPropuestos;
      }

      // JugadorPartido afectados por una propuesta de estadísticas. Los agregados
      // se rehacen DESPUÉS de commitear: el aggregator no recibe la sesión, así
      // que adentro de la transacción leería datos que todavía no están visibles.
      const jugadorPartidosARecalcular = new Set();

      // TimerManager guarda el estado del partido en memoria: si se tocan los sets
      // hay que avisarle, igual que hace la ruta directa de sets.
      const partidosARecargarEnTimer = new Set();
      const partidosConVideoNuevo = new Set();
      // Partidos a los que una oficialización les creó sets: su marcador quedó viejo.
      const partidosConSetsNuevos = new Set();
      // Qué se incorporó y qué se descartó, si se aprobó sólo una parte.
      let resumenParcial = null;
      let traspasoDeEquipo = null;
      let tieneQueEsperar = null;
      // Ficha que cambió de dueño, para avisarle al anterior.
      let fichaTransferida = null;

      // Aplicar cambios a la entidad si corresponde. Hacemos las operaciones que modifican datos
      // dentro de una transacción para asegurar atomicidad entre la solicitud y las entidades.
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          // Guardar estado intermedio de solicitud (aceptadoPor/estado) dentro de la transacción
          await solicitud.save({ session });

          if (solicitud.tipo === 'resultadoSet') {
            // Este tipo nunca tuvo rama de aplicación: caía en el `else` final y
            // aprobar la creación, edición o borrado de un set no hacía nada.
            const datos = solicitud.datosPropuestos || {};
            const partidoId = solicitud.entidad;
            const accion = datos.accion;

            if (accion === 'crear') {
              const numeroSet = Number(datos.numeroSet);
              if (!Number.isFinite(numeroSet)) {
                throw new Error('La propuesta no indica un número de set válido');
              }

              // El índice {partido, numeroSet} es único: si alguien ya creó ese set
              // mientras la solicitud esperaba, no es un error, ya está hecho.
              const existente = await SetPartido.findOne({ partido: partidoId, numeroSet })
                .session(session)
                .lean();

              if (!existente) {
                await SetPartido.create([{
                  partido: partidoId,
                  numeroSet,
                  estadoSet: datos.estadoSet || 'en_juego',
                  ganadorSet: datos.ganadorSet || 'pendiente',
                  creadoPor: solicitud.creadoPor,
                }], { session });
              }

              partidosARecargarEnTimer.add(String(partidoId));

            } else if (accion === 'actualizar') {
              const set = await SetPartido.findById(datos.setId).session(session);
              if (!set) {
                throw new Error('El set de la propuesta ya no existe');
              }
              if (String(set.partido) !== String(partidoId)) {
                throw new Error('El set no pertenece al partido de la solicitud');
              }

              // Lista blanca: datosPropuestos se arma en el cliente, así que no se
              // vuelca entero sobre el documento.
              for (const campo of ['ganadorSet', 'estadoSet', 'numeroSet']) {
                if (datos[campo] !== undefined) set[campo] = datos[campo];
              }
              // save() y no findByIdAndUpdate: el pre('validate') del schema cierra
              // el set solo cuando se le carga un ganador.
              await set.save({ session });

              partidosARecargarEnTimer.add(String(partidoId));

            } else if (accion === 'eliminar') {
              const set = await SetPartido.findById(datos.setId).session(session);

              if (set) {
                if (String(set.partido) !== String(partidoId)) {
                  throw new Error('El set no pertenece al partido de la solicitud');
                }

                // Las estadísticas del set se borran con él. Si quedaran huérfanas
                // seguirían sumando: el aggregator agrupa por jugadorPartido, no por
                // set, así que no notaría que el set ya no existe.
                const statsDelSet = await EstadisticasJugadorSet.find({ set: set._id })
                  .select('jugadorPartido')
                  .session(session)
                  .lean();

                for (const stat of statsDelSet) {
                  if (stat.jugadorPartido) jugadorPartidosARecalcular.add(String(stat.jugadorPartido));
                }

                await EstadisticasJugadorSet.deleteMany({ set: set._id }, { session });
                await set.deleteOne({ session });

                partidosARecargarEnTimer.add(String(partidoId));
              }

            } else {
              throw new Error('La propuesta no indica una acción válida sobre el set');
            }

          } else if (solicitud.tipo === 'estadisticas-set-propuesta') {
            // Los números vienen en datosPropuestos y todavía no existen como
            // filas: recién acá se materializan. Hasta que un aprobador pase por
            // este punto, los totales del partido no se movieron.
            const datos = solicitud.datosPropuestos || {};
            const visibilidad = normalizarVisibilidadObjetivo(datos.visibilidadObjetivo);

            const set = await SetPartido.findById(datos.setId).select('partido').session(session).lean();
            if (!set) {
              throw new Error('El set de la propuesta ya no existe');
            }
            if (String(set.partido) !== String(solicitud.entidad)) {
              throw new Error('El set no pertenece al partido de la solicitud');
            }

            const propuestas = [
              ...(Array.isArray(datos.estadisticasLocal) ? datos.estadisticasLocal : []),
              ...(Array.isArray(datos.estadisticasVisitante) ? datos.estadisticasVisitante : []),
            ];

            for (const item of propuestas) {
              const jugadorPartidoId = item?.jugadorPartidoId;
              if (!jugadorPartidoId) continue;

              const jp = await JugadorPartido.findById(jugadorPartidoId)
                .select('partido equipo jugador')
                .session(session)
                .lean();
              if (!jp) continue;

              // Sin esto, una solicitud aprobada podría escribir estadísticas en
              // el partido de otro con solo mandar un jugadorPartido ajeno.
              if (String(jp.partido) !== String(set.partido)) {
                throw new Error('Un jugador de la propuesta no pertenece a este partido');
              }

              const valores = item.estadisticas || {};
              await EstadisticasJugadorSet.findOneAndUpdate(
                { set: datos.setId, jugadorPartido: jugadorPartidoId },
                {
                  set: datos.setId,
                  jugadorPartido: jugadorPartidoId,
                  jugador: jp.jugador,
                  equipo: jp.equipo,
                  throws: Number(valores.throws) || 0,
                  hits: Number(valores.hits) || 0,
                  outs: Number(valores.outs) || 0,
                  catches: Number(valores.catches) || 0,
                  survive: Boolean(valores.survive),
                  estadoPublicacion: visibilidad,
                  visibilidadObjetivo: visibilidad,
                  solicitudPublicacion: solicitud._id,
                  creadoPor: solicitud.creadoPor,
                },
                { upsert: true, new: true, setDefaultsOnInsert: true, session },
              );

              jugadorPartidosARecalcular.add(String(jugadorPartidoId));
            }
          } else if (solicitud.tipo === 'estadisticas-partido-propuesta') {
            // Captura directa: los totales del partido se cargan a mano, sin sets.
            // Van a la colección manual, que es la que lee `modoVisualizacion`.
            // No se tocan los agregados automáticos: no derivan de esto.
            const datos = solicitud.datosPropuestos || {};
            const visibilidad = normalizarVisibilidadObjetivo(datos.visibilidadObjetivo);
            const filas = Array.isArray(datos.estadisticas) ? datos.estadisticas : [];

            for (const item of filas) {
              const jugadorPartidoId = item?.jugadorPartido;
              if (!jugadorPartidoId) continue;

              const jp = await JugadorPartido.findById(jugadorPartidoId)
                .select('partido')
                .session(session)
                .lean();
              if (!jp) continue;

              if (String(jp.partido) !== String(solicitud.entidad)) {
                throw new Error('Un jugador de la propuesta no pertenece a este partido');
              }

              await EstadisticasJugadorPartidoManual.findOneAndUpdate(
                { jugadorPartido: jugadorPartidoId },
                {
                  jugadorPartido: jugadorPartidoId,
                  throws: Number(item.throws) || 0,
                  hits: Number(item.hits) || 0,
                  outs: Number(item.outs) || 0,
                  catches: Number(item.catches) || 0,
                  fuente: 'ingreso-manual',
                  ultimaActualizacion: new Date(),
                  estadoPublicacion: visibilidad,
                  visibilidadObjetivo: visibilidad,
                  solicitudPublicacion: solicitud._id,
                  creadoPor: solicitud.creadoPor,
                },
                { upsert: true, new: true, setDefaultsOnInsert: true, session },
              );
            }
          } else if (solicitud.tipo === 'estadisticasJugadorSet') {
            const visibilidad = normalizarVisibilidadObjetivo(solicitud.datosPropuestos?.visibilidadObjetivo);
            await EstadisticasJugadorSet.findByIdAndUpdate(
              solicitud.entidad,
              {
                estadoPublicacion: visibilidad,
                visibilidadObjetivo: visibilidad,
                solicitudPublicacion: solicitud._id,
              },
              { session },
            );
            // La fila sale de pendiente_aprobacion: ahora sí cuenta en los totales.
            const fila = await EstadisticasJugadorSet.findById(solicitud.entidad).select('jugadorPartido').session(session).lean();
            if (fila?.jugadorPartido) jugadorPartidosARecalcular.add(String(fila.jugadorPartido));
          } else if (solicitud.tipo === 'estadisticasJugadorSet-lote') {
            // Mismo efecto que el tipo por fila, pero sobre todas las filas del set
            // de una sola vez. El filtro por `set` no es decorativo: sin él, un
            // statIds manipulado publicaría filas de otro set con esta aprobación.
            const datos = solicitud.datosPropuestos || {};
            const visibilidad = normalizarVisibilidadObjetivo(datos.visibilidadObjetivo);
            const statIds = Array.isArray(datos.statIds) ? datos.statIds : [];
            const loteSel = seleccionLote(seleccion, statIds);
            resumenParcial = loteSel.resumen;

            // Filas no elegidas: quedan rechazadas, igual que si se rechazara la solicitud
            // entera, y sus agregados se rehacen porque ya habían sumado esos números.
            if (loteSel.rechazar.length) {
              const descartadas = await EstadisticasJugadorSet.find({ _id: { $in: loteSel.rechazar }, set: solicitud.entidad })
                .select('jugadorPartido').session(session).lean();
              await EstadisticasJugadorSet.updateMany(
                { _id: { $in: loteSel.rechazar }, set: solicitud.entidad },
                { estadoPublicacion: 'rechazada', solicitudPublicacion: solicitud._id },
                { session },
              );
              descartadas.forEach((d) => d.jugadorPartido && jugadorPartidosARecalcular.add(String(d.jugadorPartido)));
            }

            if (loteSel.publicar.length) {
              await EstadisticasJugadorSet.updateMany(
                { _id: { $in: loteSel.publicar }, set: solicitud.entidad },
                {
                  estadoPublicacion: visibilidad,
                  visibilidadObjetivo: visibilidad,
                  solicitudPublicacion: solicitud._id,
                },
                { session },
              );
              // Salen de pendiente_aprobacion: ahora sí cuentan en los totales.
              const publicadas = await EstadisticasJugadorSet.find({ _id: { $in: loteSel.publicar }, set: solicitud.entidad })
                .select('jugadorPartido').session(session).lean();
              publicadas.forEach((p) => p.jugadorPartido && jugadorPartidosARecalcular.add(String(p.jugadorPartido)));
            }
          } else if (solicitud.tipo === 'planilla-equipo-oficializacion') {
            // Único punto donde la captura de un equipo entra al registro oficial.
            // Toda la mecánica (crear lo que falte sin pisar lo que exista) vive en
            // el servicio; acá solo se propaga lo que hay que recalcular después de
            // commitear.
            const datos = solicitud.datosPropuestos || {};
            const visibilidad = normalizarVisibilidadObjetivo(datos.visibilidadObjetivo);

            const resultado = await aplicarPlanillaOficializada({
              planillaId: solicitud.entidad,
              visibilidad,
              uid,
              solicitudId: solicitud._id,
              session,
              // Si se pidió sólo la estructura, ningún jugador entra aunque el aprobador no lo destilde.
              seleccion: seleccionSegunAlcance(datos.alcance, seleccion),
            });
            resumenParcial = resultado.resumen;

            resultado.jugadorPartidosARecalcular.forEach((id) => jugadorPartidosARecalcular.add(id));
            if (resultado.partidoId) partidosARecargarEnTimer.add(String(resultado.partidoId));
            if (resultado.marcadorDesactualizado) partidosConSetsNuevos.add(String(resultado.partidoId));
          } else if (solicitud.tipo === 'estadisticasJugadorPartido') {
            const visibilidad = normalizarVisibilidadObjetivo(solicitud.datosPropuestos?.visibilidadObjetivo);
            await EstadisticasJugadorPartido.findByIdAndUpdate(
              solicitud.entidad,
              {
                estadoPublicacion: visibilidad,
                visibilidadObjetivo: visibilidad,
                solicitudPublicacion: solicitud._id,
              },
              { session },
            );
            await EstadisticasJugadorPartidoManual.findByIdAndUpdate(
              solicitud.entidad,
              {
                estadoPublicacion: visibilidad,
                visibilidadObjetivo: visibilidad,
                solicitudPublicacion: solicitud._id,
              },
              { session },
            );
          } else if (solicitud.tipo === 'estadisticasEquipoPartido') {
            const visibilidad = normalizarVisibilidadObjetivo(solicitud.datosPropuestos?.visibilidadObjetivo);
            await EstadisticasEquipoPartido.findByIdAndUpdate(
              solicitud.entidad,
              {
                estadoPublicacion: visibilidad,
                visibilidadObjetivo: visibilidad,
                solicitudPublicacion: solicitud._id,
              },
              { session },
            );
          } else if (solicitud.tipo === 'jugador-equipo-crear') {
            const { jugadorId, equipoId, rol, numeroCamiseta, fechaInicio, fechaFin } = solicitud.datosPropuestos;
            const [equipo, jugador] = await Promise.all([
              equipoId ? Equipo.findById(equipoId).select('administradores creadoPor').session(session) : null,
              jugadorId ? Jugador.findById(jugadorId).select('administradores creadoPor').session(session) : null,
            ]);
            const toIds = (owner, adminsArr) => [owner, ...(adminsArr || [])].filter(Boolean).map(x => x?.toString?.() || x);
            const adminsEquipo = equipo ? toIds(equipo.creadoPor, equipo.administradores) : [];
            const adminsJugador = jugador ? toIds(jugador.creadoPor, jugador.administradores) : [];
            const creador = solicitud.creadoPor?.toString();
            const creadorEsEquipo = adminsEquipo.includes(creador);
            const creadorEsJugador = adminsJugador.includes(creador);
            const origen = creadorEsEquipo ? 'equipo' : (creadorEsJugador ? 'jugador' : 'equipo');

            /**
             * Este camino no chequeaba NADA antes de crear el contrato.
             *
             * Es la mitad del "alta doble": el DT agrega al jugador desde el panel y, en
             * paralelo, el jugador pide sumarse; al aprobar la solicitud se creaba un segundo
             * contrato superpuesto. Esos duplicados son los que después hacían fallar la
             * convocatoria de entrenamientos con un 500, porque el índice único
             * {entrenamiento, jugador} rechazaba la fila repetida.
             *
             * Se valida al APROBAR y no al crear la solicitud: entre una cosa y la otra puede
             * pasar cualquier cosa, incluido que alguien haya fichado al jugador por el otro
             * camino mientras la solicitud esperaba.
             */
            const choque = await contratoSolapado({
              jugador: jugadorId,
              equipo: equipoId,
              desde: fechaInicio,
              hasta: fechaFin,
              session,
            });
            if (choque) {
              throw new Error(mensajeSolapamiento(choque));
            }

            const nuevaRelacion = new JugadorEquipo({
              jugador: jugadorId,
              equipo: equipoId,
              rol: rol || 'jugador',
              numeroCamiseta,
              desde: fechaInicio,
              hasta: fechaFin,
              estado: 'aceptado',
              origen,
              creadoPor: solicitud.creadoPor
            });
            await nuevaRelacion.save({ session });
          } else if (solicitud.tipo === 'jugador-equipo-eliminar') {
            const { contratoId } = solicitud.datosPropuestos;
            if (!contratoId) {
              throw new Error('contratoId requerido para eliminación');
            }

            const relacion = await JugadorEquipo.findById(contratoId).session(session);
            if (!relacion) throw new Error('Relación JugadorEquipo no encontrada');
            relacion.estado = 'baja';
            relacion.hasta = new Date();
            await relacion.save({ session });
          } else if (solicitud.tipo === 'jugador-equipo-editar' && solicitud.entidad) {
            let relacion = await JugadorEquipo.findById(solicitud.entidad).session(session);
            if (!relacion && solicitud.datosPropuestos?.contratoId) {
              relacion = await JugadorEquipo.findById(solicitud.datosPropuestos.contratoId).session(session);
            }
            if (relacion) {
              const contratoSel = seleccionCamposContrato(seleccion, solicitud.datosPropuestos);
              const cambios = contratoSel.cambios;
              resumenParcial = contratoSel.resumen;
              if (cambios.rol !== undefined) relacion.rol = cambios.rol;
              if (cambios.foto !== undefined) relacion.foto = cambios.foto;

              const desde = cambios.fechaInicio !== undefined ? cambios.fechaInicio : (cambios.desde !== undefined ? cambios.desde : undefined);
              const hasta = cambios.fechaFin !== undefined ? cambios.fechaFin : (cambios.hasta !== undefined ? cambios.hasta : undefined);
              if (desde !== undefined) relacion.desde = desde;
              if (hasta !== undefined) relacion.hasta = hasta;

              if (cambios.estado !== undefined) {
                relacion.estado = cambios.estado;
                if (cambios.estado === 'baja' && !relacion.hasta) relacion.hasta = new Date();
              }

              await relacion.save({ session });
            } else {
              // No existe relacion: no hacemos rollback, sólo log
              console.log('Relación no encontrada para aplicar cambios (editar)');
            }
          } else if (solicitud.tipo === 'participacion-temporada-crear') {
            // Claves viejas de dodgeballmanager ({ equipo, temporada, mensaje }) para las pendientes previas a 1a37fe3.
            const dp = solicitud.datosPropuestos || {};
            const equipoId = dp.equipoId ?? dp.equipo;
            const temporadaId = dp.temporadaId ?? dp.temporada;
            const { estado } = dp;
            const observaciones = dp.observaciones ?? dp.mensaje;
            if (!equipoId || !temporadaId) throw new Error('equipoId y temporadaId requeridos');
            const existe = await ParticipacionTemporada.findOne({ equipo: equipoId, temporada: temporadaId }).session(session);
            if (existe && existe.estado !== 'baja') throw new Error('Ya existe una participación para este equipo y temporada');
            // Se había bajado y ahora los dos lados quieren que vuelva: se reactiva la misma inscripción.
            if (existe) existe.set({ estado: 'activo', ...(observaciones ? { observaciones } : {}) });
            const nuevaPT = existe ?? new ParticipacionTemporada({
              equipo: equipoId,
              temporada: temporadaId,
              estado: estado || 'activo',
              observaciones: observaciones || '',
              creadoPor: solicitud.creadoPor,
            });
            await nuevaPT.save({ session });
            // Lo aceptó una liga: con eso alcanza. Del lado de la organización está quien invitó o quien aprueba.
            const laPidioElEquipo = grupos.equipo?.includes(String(solicitud.creadoPor));
            await reconocerEquipos({ equipos: [equipoId], por: laPidioElEquipo ? uid : solicitud.creadoPor, temporada: temporadaId, session });
            // El alta guiada manda la fase que abre la temporada: el equipo entra también a la tabla.
            // Si el torneo ya empezó, queda inscripto en la temporada y espera al siguiente.
            const espera = dp.faseId ? await sumarAFaseInicial({ participacion: nuevaPT, faseId: dp.faseId, zona: dp.zona, session }) : null;
            tieneQueEsperar = espera ? { equipoId, mensaje: espera } : null;
          } else if (solicitud.tipo === 'jugador-temporada-crear') {
            if (Array.isArray(solicitud.datosPropuestos?.jugadorEquipoIds)) {
              await aplicarLista({ datosPropuestos: solicitud.datosPropuestos, uid: solicitud.creadoPor, session });
            } else {
            const { jugadorEquipoId, participacionTemporadaId, estado, rol, numeroCamiseta } = solicitud.datosPropuestos || {};
            if (!jugadorEquipoId || !participacionTemporadaId) throw new Error('jugadorEquipoId y participacionTemporadaId requeridos');
            const je = await JugadorEquipo.findById(jugadorEquipoId).select('jugador').session(session);
            if (!je) throw new Error('jugadorEquipo no encontrado');
            const existe = await JugadorTemporada.findOne({ jugadorEquipo: jugadorEquipoId, participacionTemporada: participacionTemporadaId }).session(session);
            if (existe) throw new Error('Ya existe un vínculo jugador-temporada para esos IDs');
            const nuevoJT = new JugadorTemporada({
              jugadorEquipo: jugadorEquipoId,
              participacionTemporada: participacionTemporadaId,
              // 'activo' no existe en el enum de JugadorTemporada (aceptado|baja|suspendido):
              // si la solicitud venía sin estado, aprobarla tiraba ValidationError.
              estado: estado || 'aceptado',
              rol: rol || 'jugador',
              numeroCamiseta,
              jugador: je.jugador,
              creadoPor: solicitud.creadoPor,
            });
            await nuevoJT.save({ session });
            }
          } else if (solicitud.tipo === 'usuario-crear-equipo') {
            const nuevoEquipo = new Equipo({
              ...solicitud.datosPropuestos,
              creadoPor: solicitud.creadoPor,
              administradores: [solicitud.creadoPor],
              // Pasó por aprobación de un Super Admin: queda verificado de entrada.
              verificado: true,
              verificadoPor: req.user.uid,
              verificadoEn: new Date(),
              activo: true
            });
            await nuevoEquipo.save({ session });
            solicitud.entidad = nuevoEquipo._id;
          } else if (solicitud.tipo === 'usuario-crear-jugador') {
            // La ficha queda vinculada al creador solo si todavía no tiene una propia. Si ya tiene,
            // se crea sin dueño (como antes) y el creador queda como admin de la ficha.
            const creadorYaTienePerfil = !!(await Jugador.findOne({ userId: solicitud.creadoPor })
              .select('_id')
              .session(session)
              .lean());
            const nuevoJugador = new Jugador(
              construirJugadorDesdeSolicitud({
                datosPropuestos: solicitud.datosPropuestos,
                creadoPor: solicitud.creadoPor,
                creadorYaTienePerfil,
              })
            );
            await nuevoJugador.save({ session });
            solicitud.entidad = nuevoJugador._id;
          } else if (solicitud.tipo === 'usuario-crear-organizacion') {
            // `contacto` es del pedido (privado), no un campo de la organización.
            const { contacto: _contacto, ...datosOrg } = solicitud.datosPropuestos ?? {};
            const nuevaOrg = new Organizacion({
              ...datosOrg,
              creadoPor: solicitud.creadoPor,
              administradores: [solicitud.creadoPor],
              activo: true
            });
            await nuevaOrg.save({ session });
            solicitud.entidad = nuevaOrg._id;
          } else if (solicitud.tipo === 'usuario-solicitar-admin-equipo') {
            const equipo = await Equipo.findById(solicitud.entidad).session(session);
            if (equipo) {
              const yaEsAdmin = equipo.administradores.some(id => id.toString() === solicitud.creadoPor.toString());
              if (!yaEsAdmin) {
                equipo.administradores.push(solicitud.creadoPor);
                await equipo.save({ session });
                traspasoDeEquipo = await apagarPorAdminPropio({ equipoId: equipo._id, usuarioId: String(solicitud.creadoPor), session });
              }
            }
          } else if (solicitud.tipo === 'usuario-solicitar-admin-jugador') {
            const jugador = await Jugador.findById(solicitud.entidad).session(session);
            if (jugador) {
              const yaEsAdmin = jugador.administradores.some(id => id.toString() === solicitud.creadoPor.toString());
              if (!yaEsAdmin) {
                jugador.administradores.push(solicitud.creadoPor);
                await jugador.save({ session });
              }
            }
          } else if (solicitud.tipo === 'jugador-claim') {
            const jugador = await Jugador.findById(solicitud.entidad).session(session);
            if (jugador) {
              // La ficha pudo cambiar de manos entre la autorización y acá (dos reclamos aprobados a la
              // vez): si ahora es de otro, sólo decide ese dueño o un admin de Overtime.
              if (tieneOtroDuenio(jugador, solicitud.creadoPor) && String(jugador.userId) !== uid && req.user.rol !== 'admin') {
                throw new Error('Este perfil ya fue reclamado por otro usuario.');
              }

              // Seguridad extra: Validar que el usuario no tenga ya otro perfil vinculado
              const yaTienePerfil = await Jugador.findOne({ 
                userId: solicitud.creadoPor, 
                _id: { $ne: jugador._id } 
              }).session(session);

              if (yaTienePerfil) {
                throw new Error(`El usuario ya tiene vinculado el perfil de ${yaTienePerfil.nombre}. No se puede vincular un segundo perfil.`);
              }

              // Si la ficha era de otro (disputa), sólo llega acá con el sí de ese dueño o de un admin.
              const { duenioAnterior } = pasarFicha(jugador, solicitud.creadoPor);
              await jugador.save({ session });
              fichaTransferida = duenioAnterior ? { duenioAnterior, nombre: jugador.nombre } : null;
            }
          } else if (solicitud.tipo === 'sede-reclamar') {
            // El reclamante pasa a ser el dueño (organización O equipo: el otro se limpia) y quien
            // lo pidió queda como admin de la sede. Lo compartido se conserva: el nuevo dueño lo revisa.
            const sede = await Sede.findById(solicitud.entidad).session(session);
            if (!sede) throw new Error('La sede ya no existe.');
            const { reclamaPara, equipoId, organizacionId } = solicitud.datosPropuestos ?? {};
            if (reclamaPara === 'equipo') {
              sede.equipo = equipoId;
              sede.organizacion = null;
            } else {
              sede.organizacion = organizacionId;
              sede.equipo = null;
            }
            const uid = String(solicitud.creadoPor);
            if (!sede.administradores.some((a) => String(a) === uid)) sede.administradores.push(uid);
            await sede.save({ session });
          } else if (solicitud.tipo === 'usuario-solicitar-admin-organizacion') {
            const org = await Organizacion.findById(solicitud.entidad).session(session);
            if (org) {
              const yaEsAdmin = org.administradores.some(id => id.toString() === solicitud.creadoPor.toString());
              if (!yaEsAdmin) {
                org.administradores.push(solicitud.creadoPor);
                await org.save({ session });
              }
            }
          } else if (solicitud.tipo === 'participacion-temporada-eliminar') {
            const targetId = solicitud.datosPropuestos?.participacionTemporadaId || solicitud.entidad;
            if (targetId) {
              const pt = await ParticipacionTemporada.findById(targetId).session(session);
              if (pt) {
                pt.estado = 'baja';
                await pt.save({ session });
              }
            }
          } else if (solicitud.tipo === 'jugador-temporada-eliminar') {
            const targetId = solicitud.datosPropuestos?.jugadorTemporadaId || solicitud.entidad;
            if (targetId) {
              const jt = await JugadorTemporada.findById(targetId).session(session);
              if (jt) {
                jt.estado = 'baja';
                await jt.save({ session });
              }
            }
          } else if (solicitud.tipo === 'editarPartidoVideo') {
            await Partido.findByIdAndUpdate(
              solicitud.entidad,
              { videoUrl: solicitud.datosPropuestos?.videoUrl || '' },
              { session },
            );
            if (solicitud.datosPropuestos?.videoUrl) partidosConVideoNuevo.add(String(solicitud.entidad));
          } else {
            // Para otras acciones que modifican entidades (usuarios, equipos, orgs, etc.)
            // mantenerse con la misma lógica pero usar .save({ session }) donde aplique.
          }

          if (resumenParcial && solicitud.estado === 'aceptado') {
            solicitud.aprobacionParcial = resumenParcial;
            await solicitud.save({ session });
          }
        });
      } catch (e) {
        console.error('Error durante transacción al aplicar cambios de solicitud:', e);
        // La transacción se revirtió: liberar el reclamo para que se pueda reintentar. Antes se
        // hacía solicitud.save() acá, que persistía estado 'aceptado' sin los cambios aplicados.
        try {
          await SolicitudEdicion.updateOne(
            { _id: solicitud._id },
            { $set: { estado: 'pendiente', fechaAceptacion: null }, $unset: { aprobadoPor: '' } },
          );
        } catch (ee) { console.error('Error liberando la solicitud tras fallo de transacción:', ee); }
        if (e instanceof ListaError) return res.status(e.status).json({ message: e.message });
        return res.status(500).json({ message: 'Error al aplicar los cambios de la solicitud', error: e.message });
      } finally {
        session.endSession();
      }

      avisarTraspaso(traspasoDeEquipo);
      if (tieneQueEsperar) {
        const { equipoId, mensaje } = tieneQueEsperar;
        avisarSinBloquear(async () => crearAviso(await adminsDelEquipo(equipoId), {
          tipo: 'solicitud-resuelta', titulo: 'Tu equipo está inscripto, pero todavía no juega', mensaje,
          link: '/dashboard', app: 'dt', entidad: 'equipo', entidadId: equipoId,
        }));
      }

      // Fuera de la transacción, ya con las filas visibles.
      for (const jugadorPartidoId of jugadorPartidosARecalcular) {
        await recalcularAgregadosDeJugadorPartido(jugadorPartidoId, uid);
      }

      for (const partidoId of partidosConSetsNuevos) {
        await recalcularMarcadorDelPartido(partidoId);
      }

      // Duración del video aprobado, para que entre en Overtime TV.
      for (const partidoId of partidosConVideoNuevo) completarDuracionesEnSegundoPlano(partidoId);

      // Organización aprobada: avisarle al creador y decirle dónde se trabaja (es otra app).
      // En segundo plano: un mail que no sale no tiene que tirar abajo una aprobación ya hecha.
      if (solicitud.tipo === 'usuario-crear-organizacion' && solicitud.estado === 'aceptado') {
        avisarOrganizacionAprobada(solicitud);
      }

      if (fichaTransferida) {
        const { duenioAnterior, nombre } = fichaTransferida;
        avisarSinBloquear(() => crearAviso([duenioAnterior], {
          tipo: 'solicitud-resuelta', ...textoFichaTransferida(nombre), link: '/dashboard',
          app: 'manager', entidad: 'solicitud', entidadId: solicitud._id, excluir: [uid],
        }));
      }

      for (const partidoId of partidosARecargarEnTimer) {
        try {
          await TimerManager.reloadMatch(partidoId);
        } catch (e) {
          console.error('No se pudo refrescar el timer del partido', partidoId, e);
        }
      }
    }

    console.log('Guardando solicitud con estado final:', solicitud.estado);
    await solicitud.save();

    // Auditoría de la decisión (antes ninguna aprobación ni rechazo quedaba registrada).
    if (solicitud.estado === 'aceptado' || solicitud.estado === 'rechazado') {
      AuditoriaService.registrar(
        uid,
        'SolicitudEdicion',
        solicitud._id,
        solicitud.estado === 'aceptado' ? 'APPROVE' : 'UPDATE',
        { tipo: solicitud.tipo, entidad: solicitud.entidad, estado: solicitud.estado, motivoRechazo: solicitud.motivoRechazo },
        req,
      ).catch((e) => console.error('No se pudo auditar la solicitud', solicitud._id, e.message));
    }

    if (solicitud.tipo === 'jugador-claim' && ['aceptado', 'rechazado'].includes(solicitud.estado)) {
      mandarMailReclamoResuelto(solicitud);
    }

    // Avisa al creador de la decisión final (aprobada o rechazada).
    if (solicitud.estado === 'aceptado' || solicitud.estado === 'rechazado') {
      const { estado: estadoFinal, motivoRechazo: motivo, tipo: tipoResuelto, creadoPor: autor, _id: idSolicitud } = solicitud;
      avisarSinBloquear(async () =>
        crearAviso([autor], {
          tipo: 'solicitud-resuelta',
          ...textoSolicitudResuelta(estadoFinal, motivo),
          link: '/notificaciones',
          app: appParaSolicitud(tipoResuelto),
          ...await avisoDeInvitacion(solicitud),
          ...await avisoDeLista(solicitud),
          entidad: 'solicitud',
          entidadId: idSolicitud,
          excluir: [uid],
        })
      );
    }

    console.log('Solicitud guardada exitosamente, enviando respuesta');
    res.status(200).json(solicitud);

  } catch (error) {
    console.error('Error al actualizar solicitud:', error);
    console.error('Stack trace:', error.stack);
    res.status(500).json({ message: 'Error al actualizar solicitud', error: error.message });
  }
});

/**
 * @swagger
 * /api/solicitudes-edicion/{id}:
 *   delete:
 *     summary: Elimina una solicitud de edición (cancelar)
 *     tags: [Solicitudes de Edición]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: ID de la solicitud a eliminar
 *     responses:
 *       200:
 *         description: Solicitud cancelada exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   example: Solicitud cancelada correctamente
 *       403:
 *         description: No autorizado para eliminar esta solicitud o la solicitud no está en estado pendiente
 *       404:
 *         description: Solicitud no encontrada
 *       500:
 *         description: Error al eliminar la solicitud
 */
/**
 * @swagger
 * /api/solicitudes-edicion/{id}:
 *   delete:
 *     summary: Elimina una solicitud pendiente
 *     description: Permite al creador eliminar una solicitud que aún esté pendiente
 *     tags: [SolicitudesEdicion]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID de la solicitud
 *     responses:
 *       200:
 *         description: Solicitud eliminada exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   example: Solicitud eliminada exitosamente
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         description: No se puede eliminar la solicitud (ya fue procesada o no es el creador)
 *       404:
 *         description: Solicitud no encontrada
 *       500:
 *         description: Error al eliminar solicitud
 */
router.delete('/:id', verificarToken, cargarRolDesdeBD, validarObjectId, async (req, res) => {
  try {
    const solicitud = await SolicitudEdicion.findById(req.params.id);
    if (!solicitud) return res.status(404).json({ message: 'Solicitud no encontrada' });
    if (solicitud.estado !== 'pendiente') return res.status(403).json({ message: 'No se puede eliminar esta solicitud' });
    const uid = req.user.uid;

    let permitido = solicitud.creadoPor.toString() === uid;

    // Permitir también a administradores del lado emisor cancelar
    if (!permitido && solicitud.tipo === 'jugador-equipo-crear') {
      const equipoId = solicitud.datosPropuestos?.equipoId;
      const jugadorId = solicitud.datosPropuestos?.jugadorId;

      const [equipo, jugador] = await Promise.all([
        equipoId ? Equipo.findById(equipoId).select('administradores creadoPor') : null,
        jugadorId ? Jugador.findById(jugadorId).select('administradores creadoPor') : null,
      ]);

      const toIds = (owner, adminsArr) => [owner, ...(adminsArr || [])]
        .filter(Boolean)
        .map(x => x?.toString?.() || x);

      const adminsEquipo = equipo ? toIds(equipo.creadoPor, equipo.administradores) : [];
      const adminsJugador = jugador ? toIds(jugador.creadoPor, jugador.administradores) : [];

      const creador = solicitud.creadoPor?.toString();
      const creadorEsEquipo = adminsEquipo.includes(creador);
      const creadorEsJugador = adminsJugador.includes(creador);

      const esAdminEquipo = adminsEquipo.includes(uid);
      const esAdminJugador = adminsJugador.includes(uid);

      if ((creadorEsEquipo && esAdminEquipo) || (creadorEsJugador && esAdminJugador)) {
        permitido = true;
      }
    }

    // Permitir siempre a admin global
    if (req.user.rol === 'admin') permitido = true;

    if (!permitido) return res.status(403).json({ message: 'No autorizado' });

    await solicitud.deleteOne();
    res.status(200).json({ message: 'Solicitud cancelada correctamente' });
  } catch (error) {
    res.status(500).json({ message: 'Error al eliminar solicitud', error: error.message });
  }
});

export default router;
