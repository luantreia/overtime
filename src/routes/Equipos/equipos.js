// routes/equipo.js
import { usuarioPorEmail } from '../../services/buscarPorEmail.js';
import express from 'express';
import { regexBusqueda } from '../../utils/escapeRegex.js';
import mongoose from 'mongoose';
import Equipo from '../../models/Equipo/Equipo.js';
import verificarToken from '../../middleware/authMiddleware.js';
import { esAdminDeEntidad } from '../../middleware/esAdminDeEntidad.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { verificarEntidad } from '../../middleware/verificarEntidad.js';
import Usuario from '../../models/Usuario.js';
import { getPaginationParams } from '../../utils/pagination.js';
import MiembroEquipo from '../../models/Equipo/MiembroEquipo.js';
import JugadorEquipo from '../../models/Jugador/JugadorEquipo.js';
import JugadorTemporada from '../../models/Jugador/JugadorTemporada.js';
import { mergePermissions, permissionImplies } from '../../constants/teamPermissions.js';
import { rolesDe } from '../../utils/rolesDeMiembro.js';
import { errorDeInicios, fijarInicios, iniciosDe } from '../../services/etapasStaffService.js';
import { datosDeUsuarios } from '../../services/staffService.js';
import { administradoresVisibles, usuarioOpcional } from '../../services/privacidadEmails.js';
import { hasTeamPermission } from '../../services/teamPermissionService.js';
import { apagarPorAdminPropio, avisarTraspaso } from '../../services/gestionEquiposService.js';
import { SIN_EQUIPOS_DE_COLOR } from '../../utils/equiposDeColor.js';

const router = express.Router();
const { Types } = mongoose;

/**
 * @swagger
 * tags:
 *   name: Equipos
 *   description: Gestión de equipos
 */

// Crear nuevo equipo
/**
 * @swagger
 * /api/equipos:
 *   post:
 *     summary: Crea un nuevo equipo
 *     tags: [Equipos]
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
 *               escudo:
 *                 type: string
 *               foto:
 *                 type: string
 *     responses:
 *       201:
 *         description: Equipo creado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Equipo'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       500:
 *         description: Error al crear equipo
 */
router.post('/', verificarToken, async (req, res) => {
  const { nombre, escudo, foto, tipo, pais } = req.body;

  if (!nombre || nombre.trim() === '') {
    return res.status(400).json({ message: 'El nombre es obligatorio' });
  }

  try {
    const existente = await Equipo.findOne({ nombre: nombre.trim() });
    if (existente) {
      return res.status(400).json({ message: 'Ya existe un equipo con ese nombre' });
    }

    const nuevoEquipo = new Equipo({
      nombre: nombre.trim(),
      escudo,
      foto,
      tipo: tipo || 'club',
      pais: pais || '',
      // Alta self-service desde el panel del DT: opera enseguida, pero sin verificar.
      // Pasa a verificado cuando una liga lo acepta, o a mano desde Admin (PUT /equipos/:id/verificacion).
      verificado: false,
      creadoPor: req.user.uid,
      administradores: [req.user.uid],
    });

    await nuevoEquipo.save();
    res.status(201).json(nuevoEquipo);
  } catch (error) {
    console.error('Error al crear equipo:', error);
    res.status(500).json({ message: 'Error al crear equipo', error: error.message });
  }
});

// PUT /equipos/:id/verificacion - marca o desmarca un equipo como verificado
/**
 * @swagger
 * /api/equipos/{id}/verificacion:
 *   put:
 *     summary: Verifica (o desverifica) un equipo. Solo Super Admin.
 *     tags: [Equipos]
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
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               verificado:
 *                 type: boolean
 *                 default: true
 *     responses:
 *       200:
 *         description: Equipo actualizado
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         description: Solo un Super Admin puede verificar equipos
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.put('/:id/verificacion', verificarToken, validarObjectId, cargarRolDesdeBD, async (req, res) => {
  if (req.user.rol !== 'admin') {
    return res.status(403).json({ message: 'Solo un Super Admin puede verificar equipos' });
  }

  const verificado = req.body?.verificado !== false;

  try {
    const equipo = await Equipo.findByIdAndUpdate(
      req.params.id,
      {
        verificado,
        verificadoPor: verificado ? req.user.uid : null,
        verificadoEn: verificado ? new Date() : null,
      },
      { new: true }
    );

    if (!equipo) {
      return res.status(404).json({ message: 'Equipo no encontrado' });
    }

    res.status(200).json(equipo);
  } catch (error) {
    console.error('Error al verificar equipo:', error);
    res.status(500).json({ message: 'Error al verificar equipo', error: error.message });
  }
});

// POST /equipos/:id/solicitar-verificacion - el DT pide que lo verifiquen y deja cómo contactarlo.
// GET  /equipos/verificaciones-pendientes  - (Super Admin) pedidos sin resolver, con el contacto.
const CAMPOS_CONTACTO = ['email', 'whatsapp', 'instagram', 'otro'];

router.post('/:id/solicitar-verificacion', verificarToken, validarObjectId, cargarRolDesdeBD, async (req, res) => {
  try {
    const equipo = await Equipo.findById(req.params.id).select('creadoPor administradores verificado');
    if (!equipo) return res.status(404).json({ message: 'Equipo no encontrado' });

    const uid = req.user.uid;
    const esAdminEquipo =
      req.user.rol === 'admin' || equipo.creadoPor === uid || (equipo.administradores || []).includes(uid);
    if (!esAdminEquipo) {
      return res.status(403).json({ message: 'Sólo quien administra el equipo puede pedir la verificación' });
    }
    if (equipo.verificado) return res.status(400).json({ message: 'El equipo ya está verificado' });

    const contacto = {};
    for (const campo of CAMPOS_CONTACTO) {
      const valor = typeof req.body?.[campo] === 'string' ? req.body[campo].trim().slice(0, 200) : '';
      contacto[campo] = valor;
    }
    if (!CAMPOS_CONTACTO.some((c) => contacto[c])) {
      return res.status(400).json({ message: 'Dejá al menos una forma de contacto' });
    }
    if (contacto.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contacto.email)) {
      return res.status(400).json({ message: 'El email no es válido' });
    }

    await Equipo.updateOne(
      { _id: equipo._id },
      { contactoVerificacion: contacto, verificacionSolicitadaEn: new Date() }
    );
    res.status(200).json({ ok: true, verificacionSolicitadaEn: new Date() });
  } catch (error) {
    console.error('Error al solicitar verificación:', error);
    res.status(500).json({ message: 'Error al solicitar verificación' });
  }
});

router.get('/verificaciones-pendientes', verificarToken, cargarRolDesdeBD, async (req, res) => {
  if (req.user.rol !== 'admin') {
    return res.status(403).json({ message: 'Solo un Super Admin puede ver los pedidos de verificación' });
  }
  try {
    const equipos = await Equipo.find({ verificado: false, verificacionSolicitadaEn: { $ne: null } })
      .select('nombre escudo tipo pais creadoPor verificacionSolicitadaEn +contactoVerificacion')
      .sort({ verificacionSolicitadaEn: 1 })
      .lean();
    res.status(200).json(equipos);
  } catch (error) {
    console.error('Error al listar verificaciones pendientes:', error);
    res.status(500).json({ message: 'Error al listar verificaciones pendientes' });
  }
});

// GET /equipos/admin - equipos que el usuario puede administrar
/**
 * @swagger
 * /api/equipos/admin:
 *   get:
 *     summary: Lista equipos administrables por el usuario
 *     tags: [Equipos]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lista de equipos
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Equipo'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       500:
 *         description: Error del servidor
 */
router.get('/admin', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const uid = req.user.uid;
    const rol = req.user.rol;

    let equipos;

    if (rol === 'admin') {
      equipos = (await Equipo.find({}, 'nombre _id tipo esSeleccionNacional pais verificado verificacionSolicitadaEn createdAt updatedAt').lean())
        .map((e) => ({ ...e, esAdmin: true, misRoles: [], misPermisos: ['team.*'] }));
    } else {
      const membresias = await MiembroEquipo.find({
        usuarioId: uid,
        estado: 'activo',
      }).select('equipo rol roles permisos').lean();

      const equiposPorMembresia = membresias.map((m) => m.equipo).filter(Boolean);

      equipos = await Equipo.find({
        $or: [
          { creadoPor: uid },
          { administradores: uid },
          ...(equiposPorMembresia.length ? [{ _id: { $in: equiposPorMembresia } }] : []),
        ]
      }, 'nombre _id tipo esSeleccionNacional pais verificado verificacionSolicitadaEn createdAt updatedAt creadoPor administradores').lean();
      // Con qué rol entra a cada uno, para que la app muestre sólo lo que puede usar.
      equipos = equipos.map(({ creadoPor, administradores, ...e }) => {
        const m = membresias.find((x) => String(x.equipo) === String(e._id));
        const misRoles = rolesDe(m);
        const permisos = mergePermissions(misRoles, m?.permisos);
        const esAdmin = String(creadoPor || '') === uid
          || (administradores || []).some((a) => String(a) === uid)
          || permissionImplies(permisos, 'team.*');
        return { ...e, esAdmin, misRoles, misPermisos: esAdmin ? ['team.*'] : permisos };
      });
    }

    res.status(200).json(equipos);
  } catch (error) {
    console.error('Error al obtener equipos administrables:', error);
    res.status(500).json({ message: 'Error al obtener equipos administrables' });
  }
});

// Obtener todos los equipos
/**
 * @swagger
 * /api/equipos:
 *   get:
 *     summary: Lista todos los equipos
 *     tags: [Equipos]
 *     responses:
 *       200:
 *         description: Lista de equipos
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Equipo'
 *       500:
 *         description: Error del servidor
 */
router.get('/', async (req, res) => {
  try {
    const { search } = req.query;
    const { page, limit, skip } = getPaginationParams(req);
    const query = { nombre: { ...SIN_EQUIPOS_DE_COLOR } };

    if (search) {
      query.nombre.$regex = regexBusqueda(search);
    }

    const [total, equipos] = await Promise.all([
      Equipo.countDocuments(query),
      Equipo.find(query)
        .skip(skip)
        .limit(limit)
        .lean()
    ]);

    return res.status(200).json({
      items: equipos,
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit))
    });
  } catch (error) {
    console.error('Error al obtener equipos:', error);
    res.status(500).json({ message: 'Error al obtener equipos', error: error.message });
  }
});

// Obtener un equipo por ID
/**
 * @swagger
 * /api/equipos/{id}:
 *   get:
 *     summary: Obtiene un equipo por ID
 *     tags: [Equipos]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Equipo obtenido
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Equipo'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
router.get('/:id', validarObjectId, async (req, res) => {
  const { id } = req.params;

  try {
    const equipo = await Equipo.findById(id)
      .populate('administradores', 'email nombre');

    if (!equipo) {
      return res.status(404).json({ message: 'Equipo no encontrado' });
    }

    res.status(200).json({
      ...equipo.toJSON(),
      administradores: await administradoresVisibles('equipo', equipo, await usuarioOpcional(req)),
    });
  } catch (error) {
    console.error('Error al obtener equipo:', error);
    res.status(500).json({ message: 'Error al obtener equipo', error: error.message });
  }
});

// Actualizar equipo (solo admins de ese equipo)
/**
 * @swagger
 * /api/equipos/{id}:
 *   put:
 *     summary: Actualiza un equipo existente
 *     tags: [Equipos]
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
 *             $ref: '#/components/schemas/Equipo'
 *     responses:
 *       200:
 *         description: Equipo actualizado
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
router.put('/:id', verificarToken, validarObjectId, cargarRolDesdeBD, esAdminDeEntidad(Equipo, 'equipo', { permiso: 'team.settings.manage' }), async (req, res) => {
  const { id } = req.params;
  const datosActualizar = { ...req.body };

  // La verificación no se edita por acá: solo Super Admin vía PUT /:id/verificacion.
  delete datosActualizar.verificado;
  delete datosActualizar.verificadoPor;
  // Tampoco la propiedad del equipo: un admin no puede reasignar el creador ni reescribir la
  // lista de administradores con un PUT genérico (eso tiene su propio flujo).
  delete datosActualizar.creadoPor;
  delete datosActualizar.administradores;
  delete datosActualizar._id;
  delete datosActualizar.verificadoEn;

  // Limpieza de campos vacíos y tipos
  if ('colores' in datosActualizar && Array.isArray(datosActualizar.colores)) {
    datosActualizar.colores = datosActualizar.colores.filter(c => c);
  }
  if ('pais' in datosActualizar && datosActualizar.pais === undefined) {
    datosActualizar.pais = '';
  }
  if ('escudo' in datosActualizar && typeof datosActualizar.escudo !== 'string') {
    datosActualizar.escudo = '';
  }
  if ('tipo' in datosActualizar && !datosActualizar.tipo) {
    datosActualizar.tipo = 'club';
  }
  if ('descripcion' in datosActualizar && !datosActualizar.descripcion) {
    datosActualizar.descripcion = '';
  }
  if ('sitioWeb' in datosActualizar && !datosActualizar.sitioWeb) {
    datosActualizar.sitioWeb = '';
  }
  if ('redesSociales' in datosActualizar) {
    const redes = datosActualizar.redesSociales && typeof datosActualizar.redesSociales === 'object'
      ? datosActualizar.redesSociales
      : {};
    datosActualizar.redesSociales = {
      instagram: redes.instagram || '',
      facebook: redes.facebook || '',
      twitter: redes.twitter || '',
      tiktok: redes.tiktok || '',
      youtube: redes.youtube || '',
    };
  }
  if ('esSeleccionNacional' in datosActualizar) {
    datosActualizar.esSeleccionNacional = !!datosActualizar.esSeleccionNacional;
  }

  if (!datosActualizar.nombre || datosActualizar.nombre.trim() === '') {
    return res.status(400).json({ message: 'El nombre es obligatorio' });
  }

  try {
    const equipoExistente = await Equipo.findOne({ nombre: datosActualizar.nombre.trim(), _id: { $ne: id } });
    if (equipoExistente) {
      return res.status(400).json({ message: 'Ya existe otro equipo con ese nombre' });
    }

    const equipoActualizado = await Equipo.findByIdAndUpdate(
      id,
      datosActualizar,
      { new: true, runValidators: true }
    );

    if (!equipoActualizado) {
      return res.status(404).json({ message: 'Equipo no encontrado' });
    }

    res.status(200).json(equipoActualizado);
  } catch (error) {
    console.error('Error al actualizar equipo:', error);
    res.status(500).json({ message: 'Error al actualizar equipo', error: error.message });
  }
});

// Eliminar equipo
/**
 * @swagger
 * /api/equipos/{id}:
 *   delete:
 *     summary: Elimina un equipo
 *     tags: [Equipos]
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
 *         description: Equipo eliminado
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
router.delete('/:id', verificarToken, validarObjectId, cargarRolDesdeBD, esAdminDeEntidad(Equipo, 'equipo', { heredar: false }), async (req, res) => {
  try {
    const equipo = await Equipo.findByIdAndDelete(req.params.id);
    if (!equipo) {
      return res.status(404).json({ message: 'Equipo no encontrado' });
    }
    res.status(200).json({ message: 'Equipo eliminado correctamente' });
  } catch (error) {
    console.error('Error al eliminar equipo:', error);
    res.status(500).json({ message: 'Error al eliminar equipo', error: error.message });
  }
});

/**
 * @swagger
 * /api/equipos/{id}/administradores:
 *   get:
 *     summary: Lista administradores de un equipo
 *     tags: [Equipos]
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
router.get('/:id/administradores', verificarEntidad(Equipo, 'id', 'equipo'), async (req, res) => {
  try {
    await req.equipo.populate('administradores', 'email nombre');
    res.status(200).json(await administradoresVisibles('equipo', req.equipo, await usuarioOpcional(req)));
  } catch (error) {
    console.error('Error al obtener administradores:', error);
    res.status(500).json({ message: 'Error al obtener administradores' });
  }
});

/**
 * @swagger
 * /api/equipos/{id}/administradores:
 *   post:
 *     summary: Agrega un administrador a un equipo
 *     tags: [Equipos]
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
 *       500:
 *         description: Error del servidor
 */
router.post('/:id/administradores', verificarToken, cargarRolDesdeBD, verificarEntidad(Equipo, 'id', 'equipo'), async (req, res) => {
  try {
    const uid = req.user.uid;
    const equipo = req.equipo;
    const { adminUid, email } = req.body;

    if (!adminUid && !email) {
      return res.status(400).json({ message: 'Se requiere adminUid o email' });
    }

    let usuarioAdminId = adminUid;

    // Buscar UID a partir del email si no se pasó adminUid
    if (email && !adminUid) {
      const usuario = await usuarioPorEmail(email);
      if (!usuario) return res.status(404).json({ message: 'Usuario no encontrado' });
      usuarioAdminId = usuario._id.toString();
    }

    const esAdmin =
      equipo.creadoPor?.toString() === uid ||
      (equipo.administradores || []).some((a) => a.toString() === uid);

    if (!esAdmin && req.user.rol !== 'admin') {
      return res.status(403).json({ message: 'No autorizado para modificar administradores' });
    }

    if (!equipo.administradores.includes(usuarioAdminId)) {
      equipo.administradores.push(usuarioAdminId);
      await equipo.save();
      avisarTraspaso(await apagarPorAdminPropio({ equipoId: equipo._id, usuarioId: usuarioAdminId }));
    }

    await equipo.populate('administradores', 'email nombre');

    return res.status(200).json({ administradores: equipo.administradores });
  } catch (error) {
    console.error('Error al agregar administrador:', error);
    res.status(500).json({ message: 'Error al agregar administrador' });
  }
});

/**
 * @swagger
 * /api/equipos/{id}/administradores/{adminUid}:
 *   delete:
 *     summary: Quita un administrador de un equipo
 *     tags: [Equipos]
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
 *       500:
 *         description: Error del servidor
 */
router.delete('/:id/administradores/:adminUid', verificarToken, cargarRolDesdeBD, verificarEntidad(Equipo, 'id', 'equipo'), async (req, res) => {
  try {
    const uid = req.user.uid;
    const equipo = req.equipo;
    const { adminUid } = req.params;

    const esAdmin = equipo.creadoPor?.toString() === uid || (equipo.administradores || []).some(a => a.toString() === uid);
    if (!esAdmin && req.user.rol !== 'admin') {
      return res.status(403).json({ message: 'No autorizado para modificar administradores' });
    }

    equipo.administradores = (equipo.administradores || []).filter(a => a.toString() !== adminUid);
    await equipo.save();

    await equipo.populate('administradores', 'email nombre');
    res.status(200).json({ administradores: equipo.administradores });
  } catch (error) {
    console.error('Error al quitar administrador:', error);
    res.status(500).json({ message: 'Error al quitar administrador' });
  }
});

/**
 * @swagger
 * /api/equipos/{id}/categorias:
 *   get:
 *     summary: Agrupa a los jugadores del equipo por modalidad y categoría en las que jugaron con este equipo
 *     tags: [Equipos]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Lista de grupos modalidad+categoría con jugadores vigentes e históricos
 *       500:
 *         description: Error del servidor
 */
router.get('/:id/categorias', validarObjectId, async (req, res) => {
  try {
    const equipoId = req.params.id;

    const jugadorEquipos = await JugadorEquipo.find({ equipo: equipoId }).select('_id').lean();
    const jugadorEquipoIds = jugadorEquipos.map((je) => je._id);

    const jugadorTemporadas = await JugadorTemporada.find({ jugadorEquipo: { $in: jugadorEquipoIds } })
      .populate({
        path: 'participacionTemporada',
        populate: {
          path: 'temporada',
          populate: {
            path: 'competencia',
            select: 'modalidad categoria',
          },
        },
      })
      .populate({
        path: 'jugador',
        select: 'nombre tag alias foto',
      })
      .lean();

    const hoy = new Date();
    const grupos = new Map();

    jugadorTemporadas.forEach((jt) => {
      const competencia = jt.participacionTemporada?.temporada?.competencia;
      const jugador = jt.jugador;
      if (!competencia || !jugador) return;

      const modalidad = competencia.modalidad || 'Sin modalidad';
      const categoria = competencia.categoria || 'Sin categoría';
      const key = `${modalidad}|${categoria}`;

      if (!grupos.has(key)) {
        grupos.set(key, {
          modalidad,
          categoria,
          actualesMap: new Map(),
          historialMap: new Map(),
        });
      }

      const grupo = grupos.get(key);
      const esVigente = jt.estado === 'aceptado' && (!jt.hasta || new Date(jt.hasta) >= hoy);
      const jugadorId = String(jugador._id);
      const jugadorInfo = {
        id: jugadorId,
        nombre: jugador.nombre,
        alias: jugador.alias,
        foto: jugador.foto,
      };

      if (esVigente) {
        grupo.actualesMap.set(jugadorId, jugadorInfo);
      } else {
        grupo.historialMap.set(jugadorId, jugadorInfo);
      }
    });

    const resultado = Array.from(grupos.values())
      .map((g) => ({
        modalidad: g.modalidad,
        categoria: g.categoria,
        jugadoresActuales: Array.from(g.actualesMap.values()),
        jugadoresHistorial: Array.from(g.historialMap.values()),
      }))
      .sort((a, b) => `${a.modalidad}${a.categoria}`.localeCompare(`${b.modalidad}${b.categoria}`));

    res.status(200).json(resultado);
  } catch (error) {
    console.error('Error al obtener categorías del equipo:', error);
    res.status(500).json({ message: 'Error al obtener categorías del equipo' });
  }
});

// Miembros del equipo (roles + permisos específicos)
router.get(
  '/:id/miembros',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  esAdminDeEntidad(Equipo, 'equipo'),
  async (req, res) => {
    try {
      const miembros = await MiembroEquipo.find({ equipo: req.params.id })
        .sort({ createdAt: -1 })
        .lean();

      const [personas, inicios] = await Promise.all([datosDeUsuarios(miembros.map((m) => m.usuarioId)), iniciosDe(miembros)]);
      return res.status(200).json({
        miembros: miembros.map((m, i) => ({ ...m, roles: rolesDe(m), inicios: inicios[i], usuario: personas.get(String(m.usuarioId)) || null })),
      });
    } catch (error) {
      console.error('Error al listar miembros del equipo:', error);
      return res.status(500).json({ message: 'Error al listar miembros del equipo' });
    }
  }
);

router.post(
  '/:id/miembros',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  esAdminDeEntidad(Equipo, 'equipo'),
  async (req, res) => {
    try {
      const { usuarioId, rol = 'otro', roles, permisos = [], estado = 'activo', notas = '', inicios } = req.body;

      if (!usuarioId || typeof usuarioId !== 'string') {
        return res.status(400).json({ message: 'usuarioId es obligatorio' });
      }
      const fechaMal = errorDeInicios(inicios);
      if (fechaMal) return res.status(400).json({ message: fechaMal });

      const yaExiste = await MiembroEquipo.findOne({ equipo: req.params.id, usuarioId });
      if (yaExiste) {
        return res.status(409).json({ message: 'El usuario ya es miembro de este equipo' });
      }

      const miembro = await MiembroEquipo.create({
        equipo: req.params.id,
        usuarioId,
        rol,
        ...(Array.isArray(roles) ? { roles } : {}),
        permisos, // el modelo les suma los de cada rol
        estado,
        notas,
        creadoPor: req.user.uid,
        actualizadoPor: req.user.uid,
      });
      await fijarInicios(miembro, inicios);

      return res.status(201).json(miembro);
    } catch (error) {
      console.error('Error al crear miembro del equipo:', error);
      return res.status(400).json({ message: error.message || 'Error al crear miembro del equipo' });
    }
  }
);

router.put(
  '/:id/miembros/:usuarioId',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  esAdminDeEntidad(Equipo, 'equipo'),
  async (req, res) => {
    try {
      const { rol, roles, permisos, estado, notas, inicios } = req.body;
      const { id: equipoId, usuarioId } = req.params;
      const fechaMal = errorDeInicios(inicios);
      if (fechaMal) return res.status(400).json({ message: fechaMal });

      const miembro = await MiembroEquipo.findOne({ equipo: equipoId, usuarioId });
      if (!miembro) {
        return res.status(404).json({ message: 'Miembro no encontrado en este equipo' });
      }

      if (rol !== undefined) miembro.rol = rol;
      if (Array.isArray(roles)) {
        if (!roles.length) return res.status(400).json({ message: 'Elegí al menos un rol, o quitá a la persona' });
        miembro.roles = roles;
        miembro.permisos = []; // los permisos salen de los roles
      }
      if (Array.isArray(permisos)) miembro.permisos = permisos;
      if (estado !== undefined) miembro.estado = estado;
      if (notas !== undefined) miembro.notas = notas;
      miembro.actualizadoPor = req.user.uid;

      await miembro.save();
      await fijarInicios(miembro, inicios);
      return res.status(200).json(miembro);
    } catch (error) {
      console.error('Error al actualizar miembro del equipo:', error);
      return res.status(400).json({ message: error.message || 'Error al actualizar miembro del equipo' });
    }
  }
);

router.delete(
  '/:id/miembros/:usuarioId',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  esAdminDeEntidad(Equipo, 'equipo'),
  async (req, res) => {
    try {
      const { id: equipoId, usuarioId } = req.params;
      const eliminado = await MiembroEquipo.findOneAndDelete({ equipo: equipoId, usuarioId });

      if (!eliminado) {
        return res.status(404).json({ message: 'Miembro no encontrado en este equipo' });
      }

      return res.status(200).json({ message: 'Miembro removido del equipo' });
    } catch (error) {
      console.error('Error al remover miembro del equipo:', error);
      return res.status(500).json({ message: 'Error al remover miembro del equipo' });
    }
  }
);

router.get(
  '/:id/mis-permisos',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  async (req, res) => {
    try {
      const equipoId = req.params.id;
      const usuarioId = req.user.uid;
      const rolGlobal = req.user.rol;

      const [canCaptureStats, canEditStats] = await Promise.all([
        hasTeamPermission({
          equipoId,
          usuarioId,
          rolGlobal,
          permission: 'stats.capture',
        }),
        hasTeamPermission({
          equipoId,
          usuarioId,
          rolGlobal,
          permission: 'stats.edit',
        }),
      ]);

      return res.status(200).json({
        equipoId,
        canCaptureStats,
        canEditStats,
      });
    } catch (error) {
      console.error('Error al obtener mis permisos de equipo:', error);
      return res.status(500).json({ message: 'Error al obtener permisos del equipo' });
    }
  }
);



export default router;

