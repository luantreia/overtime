import { usuarioPorEmail } from '../services/buscarPorEmail.js';
import express from 'express';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import { esAdminDeEntidad } from '../middleware/esAdminDeEntidad.js';
import { validarObjectId } from '../middleware/validacionObjectId.js';
import Organizacion from '../models/Organizacion.js';
import Usuario from '../models/Usuario.js';
import { verificarEntidad } from '../middleware/verificarEntidad.js';
import { hasOrgPermission, esAdminDeOrganizacion } from '../services/orgPermissionService.js';
import MiembroOrganizacion from '../models/Organizacion/MiembroOrganizacion.js';
import Competencia from '../models/Competencia/Competencia.js';
import { mergeOrgPermissions, orgPermissionImplies } from '../constants/orgPermissions.js';
import { administradoresVisibles, usuarioOpcional } from '../services/privacidadEmails.js';
import { rolesDe } from '../utils/rolesDeMiembro.js';
import { conEstado, estadoDeOrganizaciones, exigirPuedeCrear, nombreLibre, reportar } from '../services/reconocimientoService.js';

const router = express.Router();

/** Errores con mensaje para la persona; el resto sigue como estaba en cada ruta. */
const conMensaje = (res, e) => res.status(e.status).json({ message: e.message, codigo: e.codigo });

/**
 * @swagger
 * tags:
 *   name: Organizaciones
 *   description: Gestión de organizaciones
 */

// Crear organización (usuario autenticado)
/**
 * @swagger
 * /api/organizaciones:
 *   post:
 *     summary: Crea una organización. No espera aprobación; queda como nueva hasta que la avale una reconocida
 *     tags: [Organizaciones]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [nombre]
 *             properties:
 *               nombre:
 *                 type: string
 *               descripcion:
 *                 type: string
 *     responses:
 *       201:
 *         description: Organización creada
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Organizacion'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 */
router.post(
  '/',
  verificarToken,
  cargarRolDesdeBD,
  async (req, res) => {
    try {
      const { nombre, descripcion, verificada, logo, sitioWeb, videoFondoUrl } = req.body;

      const creadoPor = req.user.uid;
      if (!creadoPor) return res.status(401).json({ error: 'No autenticado.' });
      const esSuperAdmin = req.user.rol === 'admin';
      if (!esSuperAdmin) await exigirPuedeCrear(creadoPor);
      const nueva = new Organizacion({
        nombre: await nombreLibre(nombre),
        nueva: !esSuperAdmin,
        descripcion,
        logo,
        sitioWeb,
        videoFondoUrl,
        creadoPor,
        administradores: [creadoPor],
        // Solo un administrador del sistema puede crear una organización ya verificada
        verificada: esSuperAdmin ? (verificada || false) : false
      });
      const guardada = await nueva.save();
      res.status(201).json(guardada);
    } catch (e) {
      if (e.status) return conMensaje(res, e);
      res.status(400).json({ message: 'Error al crear organización', error: e.message });
    }
  }
);

// Listar todas las organizaciones (público)
/**
 * @swagger
 * /api/organizaciones:
 *   get:
 *     summary: Lista todas las organizaciones
 *     tags: [Organizaciones]
 *     responses:
 *       200:
 *         description: Lista de organizaciones
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Organizacion'
 *       500:
 *         description: Error del servidor
 */
router.get('/', async (req, res) => {
  try {
    const [organizaciones, estado, quien] = await Promise.all([
      Organizacion.find().sort({ nombre: 1 }).lean(), estadoDeOrganizaciones(), usuarioOpcional(req),
    ]);
    const lista = organizaciones.map((o) => conEstado(o, estado));
    // El Super Admin ve también las que salieron por reportes, y por qué.
    res.json(quien?.rol === 'admin'
      ? lista.map((o) => ({ ...o, reportes: estado.reportes.get(String(o._id)) ?? null }))
      : lista.filter((o) => !o.oculta));
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener organizaciones' });
  }
});

// Obtener organizaciones que el usuario puede administrar
/**
 * @swagger
 * /api/organizaciones/admin:
 *   get:
 *     summary: Lista organizaciones administrables por el usuario
 *     tags: [Organizaciones]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lista de organizaciones
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       500:
 *         description: Error del servidor
 */
router.get('/admin', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const uid = req.user.uid;
    const rol = req.user.rol;

    let organizaciones;

    // La proyección tiene que incluir todo lo que el formulario de "Mi organización" (Overtime-
    // Organizaciones) manda de vuelta en el PUT: ese form se inicializa con lo que llega de acá,
    // así que un campo que no viene se inicializa vacío y al guardar cualquier otro cambio lo
    // pisa con ''. Faltaban logo y redesSociales, que se borraban solos.
    const PROYECCION_ADMIN =
      'nombre _id descripcion activa verificada sitioWeb logo redesSociales videoFondoUrl createdAt updatedAt';

    if (rol === 'admin') {
      organizaciones = await Organizacion.find({}, PROYECCION_ADMIN).lean();
      organizaciones = organizaciones.map((o) => ({ ...o, esAdmin: true, misRoles: [] }));
    } else {
      // También las que integra como staff y las de competencias que organiza.
      const [membresias, porCompetencia] = await Promise.all([
        MiembroOrganizacion.find({ usuarioId: uid, estado: 'activo' }).select('organizacion rol roles permisos').lean(),
        Competencia.find({ $or: [{ creadoPor: uid }, { administradores: uid }] }).distinct('organizacion'),
      ]);
      organizaciones = await Organizacion.find({
        $or: [
          { creadoPor: uid },
          { administradores: uid },
          { _id: { $in: [...membresias.map((m) => m.organizacion), ...porCompetencia] } },
        ]
      }, `${PROYECCION_ADMIN} creadoPor administradores`).lean();
      organizaciones = organizaciones.map(({ creadoPor, administradores, ...o }) => {
        const m = membresias.find((x) => String(x.organizacion) === String(o._id));
        const misRoles = rolesDe(m);
        const esAdmin = String(creadoPor || '') === uid
          || (administradores || []).some((a) => String(a) === uid)
          || orgPermissionImplies(mergeOrgPermissions(misRoles, m?.permisos), 'org.*');
        return { ...o, esAdmin, misRoles };
      });
    }

    const estado = await estadoDeOrganizaciones();
    res.status(200).json(organizaciones.map((o) => conEstado(o, estado)));
  } catch (error) {
    console.error('Error al obtener organizaciones administrables:', error);
    res.status(500).json({ message: 'Error al obtener organizaciones administrables' });
  }
});

// Obtener organización por ID (público)
/**
 * @swagger
 * /api/organizaciones/{id}:
 *   get:
 *     summary: Obtiene una organización por ID
 *     tags: [Organizaciones]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Organización obtenida
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
router.get(
  '/:id',
  validarObjectId,
  async (req, res) => {
    try {
      const org = await Organizacion.findById(req.params.id).lean();
      if (!org) return res.status(404).json({ message: 'Organización no encontrada' });
      res.json(conEstado(org, await estadoDeOrganizaciones()));
    } catch (error) {
      res.status(500).json({ message: 'Error al obtener organización' });
    }
  }
);

/**
 * @swagger
 * /api/organizaciones/{id}/reportes:
 *   post:
 *     summary: Reporta una organización nueva. Con 3 cuentas distintas sale de los listados
 *     tags: [Organizaciones]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       204: { description: Reporte recibido }
 *       403: { description: Falta confirmar el email }
 *       409: { description: La organización ya está reconocida }
 */
router.post('/:id/reportes', validarObjectId, verificarToken, async (req, res) => {
  try {
    await reportar({ organizacionId: req.params.id, uid: req.user.uid, motivo: req.body?.motivo });
    res.status(204).end();
  } catch (error) {
    if (error.status) return conMensaje(res, error);
    console.error('Error al reportar organización:', error);
    res.status(500).json({ message: 'No pudimos enviar el reporte' });
  }
});

// Actualizar organización (solo admins o creador)
/**
 * @swagger
 * /api/organizaciones/{id}:
 *   put:
 *     summary: Actualiza una organización
 *     tags: [Organizaciones]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/Organizacion'
 *     responses:
 *       200:
 *         description: Organización actualizada
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.put(
  '/:id',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  esAdminDeEntidad(Organizacion, 'organizacion'),
  async (req, res) => {
    try {
      const isSystemAdmin = req.user.rol === 'admin';
      
      const camposPermitidos = (({ nombre, descripcion, logo, sitioWeb, videoFondoUrl, redesSociales, activa, verificada }) => {
        const base = { nombre, descripcion, logo, sitioWeb, activa };
        if (videoFondoUrl !== undefined) base.videoFondoUrl = videoFondoUrl;
        if (redesSociales && typeof redesSociales === 'object') {
          base.redesSociales = {
            instagram: redesSociales.instagram || '',
            facebook: redesSociales.facebook || '',
            twitter: redesSociales.twitter || '',
            tiktok: redesSociales.tiktok || '',
            youtube: redesSociales.youtube || '',
          };
        }
        // Solo permitimos modificar 'verificada' si es administrador del sistema
        if (isSystemAdmin && verificada !== undefined) {
          base.verificada = verificada;
        }
        return base;
      })(req.body);

      if (!isSystemAdmin && camposPermitidos.nombre !== undefined && camposPermitidos.nombre !== req.organizacion.nombre) {
        camposPermitidos.nombre = await nombreLibre(camposPermitidos.nombre, req.organizacion._id);
      }
      // Reconocerla a mano es la última instancia, para cuando hay un conflicto.
      if (isSystemAdmin && typeof req.body.nueva === 'boolean') camposPermitidos.nueva = req.body.nueva;

      Object.assign(req.organizacion, camposPermitidos);
      const orgActualizada = await req.organizacion.save();
      res.json(orgActualizada);
    } catch (error) {
      if (error.status) return conMensaje(res, error);
      res.status(400).json({ message: 'Error al actualizar organización', error: error.message });
    }
  }
);

/**
 * @swagger
 * /api/organizaciones/{id}/administradores:
 *   get:
 *     summary: Lista administradores de una organización
 *     tags: [Organizaciones]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Lista de administradores
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
router.get(
  '/:id/administradores',
  verificarEntidad(Organizacion, 'id', 'organizacion'),
  async (req, res) => {
    try {
      await req.organizacion.populate('administradores', 'email nombre');
      res.status(200).json({
        administradores: await administradoresVisibles('organizacion', req.organizacion, await usuarioOpcional(req)),
      });
    } catch (error) {
      console.error('Error al obtener administradores:', error);
      res.status(500).json({ message: 'Error al obtener administradores' });
    }
  }
);

/**
 * @swagger
 * /api/organizaciones/{id}/administradores:
 *   post:
 *     summary: Agrega un administrador a una organización
 *     tags: [Organizaciones]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               adminUid:
 *                 type: string
 *               email:
 *                 type: string
 *                 format: email
 *     responses:
 *       200:
 *         description: Administrador agregado
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.post(
  '/:id/administradores',
  verificarToken,
  cargarRolDesdeBD,
  verificarEntidad(Organizacion, 'id', 'organizacion'),
  async (req, res) => {
    try {
      const uid = req.user.uid;
      const organizacion = req.organizacion;
      const { adminUid, email } = req.body;

      if (!adminUid && !email) {
        return res.status(400).json({ message: 'Se requiere adminUid o email' });
      }

      let usuarioAdminId = adminUid;

      if (email && !adminUid) {
        const usuario = await usuarioPorEmail(email);
        if (!usuario) return res.status(404).json({ message: 'Usuario no encontrado' });
        usuarioAdminId = usuario._id.toString();
      }

      const esAdmin =
        organizacion.creadoPor?.toString() === uid ||
        (organizacion.administradores || []).some((a) => a.toString() === uid);

      if (!esAdmin && req.user.rol !== 'admin') {
        return res.status(403).json({ message: 'No autorizado para modificar administradores' });
      }

      if (!organizacion.administradores) {
        organizacion.administradores = [];
      }

      if (!organizacion.administradores.some((a) => a.toString() === usuarioAdminId)) {
        organizacion.administradores.push(usuarioAdminId);
        await organizacion.save();
      }

      await organizacion.populate('administradores', 'email nombre');

      res.status(200).json({ administradores: organizacion.administradores });
    } catch (error) {
      console.error('Error al agregar administrador:', error);
      res.status(500).json({ message: 'Error al agregar administrador' });
    }
  }
);

/**
 * @swagger
 * /api/organizaciones/{id}/administradores/{adminUid}:
 *   delete:
 *     summary: Quita un administrador de una organización
 *     tags: [Organizaciones]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *       - in: path
 *         name: adminUid
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Administrador quitado
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.delete(
  '/:id/administradores/:adminUid',
  verificarToken,
  cargarRolDesdeBD,
  verificarEntidad(Organizacion, 'id', 'organizacion'),
  async (req, res) => {
    try {
      const uid = req.user.uid;
      const organizacion = req.organizacion;
      const { adminUid } = req.params;

      const esAdmin =
        organizacion.creadoPor?.toString() === uid ||
        (organizacion.administradores || []).some((a) => a.toString() === uid);

      if (!esAdmin && req.user.rol !== 'admin') {
        return res.status(403).json({ message: 'No autorizado para modificar administradores' });
      }

      if (organizacion.administradores && organizacion.administradores.length > 0) {
        organizacion.administradores = organizacion.administradores.filter(
          (a) => a.toString() !== adminUid
        );
        await organizacion.save();
      }

      await organizacion.populate('administradores', 'email nombre');
      res.status(200).json({ administradores: organizacion.administradores || [] });
    } catch (error) {
      console.error('Error al quitar administrador:', error);
      res.status(500).json({ message: 'Error al quitar administrador' });
    }
  }
);

// Eliminar organización (solo admins o creador)
/**
 * @swagger
 * /api/organizaciones/{id}:
 *   delete:
 *     summary: Elimina una organización
 *     tags: [Organizaciones]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Eliminada correctamente
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.delete(
  '/:id',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  esAdminDeEntidad(Organizacion, 'organizacion', { heredar: false }),
  async (req, res) => {
    try {
      await req.organizacion.deleteOne();
      res.json({ message: 'Organización eliminada' });
    } catch (error) {
      res.status(500).json({ message: 'Error al eliminar organización', error: error.message });
    }
  }
);


// Endpoint para obtener permisos del usuario en una organización
/**
 * @swagger
 * /api/organizaciones/{id}/mis-permisos:
 *   get:
 *     summary: Obtiene permisos del usuario en una organización
 *     tags: [Organizaciones]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Permisos del usuario
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 organizacionId:
 *                   type: string
 *                 canManageTeams:
 *                   type: boolean
 *                 canManageEvents:
 *                   type: boolean
 *                 canManageMembers:
 *                   type: boolean
 *                 canViewPrivate:
 *                   type: boolean
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.get(
  '/:id/mis-permisos',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  async (req, res) => {
    try {
      const organizacionId = req.params.id;
      const usuarioId = req.user.uid;
      const rolGlobal = req.user.rol;

      const puede = (permission) => hasOrgPermission({ organizacionId, usuarioId, rolGlobal, permission });
      const [esAdmin, canManageTeams, canManageEvents, canCreateEvents, canViewPrivate, canManageVideos, canManageStats, competencias] = await Promise.all([
        esAdminDeOrganizacion({ organizacionId, usuarioId, rolGlobal }),
        puede('teams.manage'),
        puede('events.manage'),
        puede('events.create'),
        puede('org.view_private'),
        puede('videos.manage'),
        puede('stats.manage'),
        Competencia.find({ organizacion: organizacionId, $or: [{ creadoPor: usuarioId }, { administradores: usuarioId }] }).distinct('_id'),
      ]);

      return res.status(200).json({
        organizacionId,
        esAdmin,
        canManageTeams,
        canManageEvents,
        canCreateEvents,
        canManageMembers: esAdmin, // sólo el admin suma gente
        canViewPrivate,
        canManageVideos,
        canManageStats,
        // Las que organiza sin gestionar la organización entera.
        competencias,
      });
    } catch (error) {
      console.error('Error al obtener permisos de organización:', error);
      return res.status(500).json({ message: 'Error al obtener permisos de la organización' });
    }
  }
);

export default router;
