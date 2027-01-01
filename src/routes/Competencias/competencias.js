import { usuarioPorEmail } from '../../services/buscarPorEmail.js';
import express from 'express';
import mongoose from 'mongoose';
import Competencia from '../../models/Competencia/Competencia.js';
import Temporada from '../../models/Competencia/Temporada.js';
import Fase from '../../models/Competencia/Fase.js';
import ParticipacionTemporada from '../../models/Equipo/ParticipacionTemporada.js';
import ParticipacionFase from '../../models/Equipo/ParticipacionFase.js';
import verificarToken from '../../middleware/authMiddleware.js';
import Organizacion from '../../models/Organizacion.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { esAdminDeEntidad } from '../../middleware/esAdminDeEntidad.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import { verificarEntidad } from '../../middleware/verificarEntidad.js';
import Usuario from '../../models/Usuario.js';
import { puedeSumarGenteACompetencia } from '../../services/competenciaPermissionService.js';
import { hasOrgPermission } from '../../services/orgPermissionService.js';
import { crearAltaGuiada, datosParaAlta } from '../../services/altaGuiadaService.js';
import { administradoresVisibles, usuarioOpcional } from '../../services/privacidadEmails.js';
import { estadoDeOrganizaciones } from '../../services/reconocimientoService.js';
import { sinCamposProtegidos } from '../../utils/camposProtegidos.js';
import { borrarCompetencia, exigirCambioPermitido, queTieneCompetencia } from '../../services/proteccionCompetencias.js';

const router = express.Router();

/**
 * @swagger
 * tags:
 *   name: Competencias
 *   description: Gestión de competencias
 */

// Obtener todas las competencias (público)
/**
 * @swagger
 * /api/competencias:
 *   get:
 *     summary: Lista todas las competencias
 *     tags: [Competencias]
 *     responses:
 *       200:
 *         description: Lista de competencias
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Competencia'
 *       500:
 *         description: Error al obtener competencias
 */
router.get('/', 
  async (req, res) => {
  try {
    // Filtros opcionales. Se validan contra el schema: un valor que no existe en el enum
    // responde 400 en vez de devolver 0 resultados (o, como antes, ignorarse y traer todas).
    const filtro = {};
    const estadosValidos = Competencia.schema.path('estado').enumValues;
    if (req.query.estado !== undefined) {
      const estados = String(req.query.estado).split(',').map((e) => e.trim()).filter(Boolean);
      const invalidos = estados.filter((e) => !estadosValidos.includes(e));
      if (invalidos.length) {
        return res.status(400).json({ error: `estado inválido: ${invalidos.join(', ')}`, validos: estadosValidos });
      }
      if (estados.length) filtro.estado = estados.length === 1 ? estados[0] : { $in: estados };
    }
    if (req.query.organizacion !== undefined) {
      const org = String(req.query.organizacion);
      if (!mongoose.Types.ObjectId.isValid(org)) return res.status(400).json({ error: 'organizacion inválida' });
      filtro.organizacion = org;
    }
    const [competencias, { nuevas, ocultas }] = await Promise.all([
      Competencia.find(filtro).populate('organizacion', 'nombre logo').populate('certamen', 'nombre tipo foto').lean(),
      estadoDeOrganizaciones(),
    ]);
    // Las de una organización que salió por reportes sólo se ven preguntando por ella.
    res.json(competencias
      .filter((c) => filtro.organizacion || !ocultas.has(String(c.organizacion?._id)))
      .map((c) => (nuevas.has(String(c.organizacion?._id)) ? { ...c, organizacion: { ...c.organizacion, nueva: true } } : c)));
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener competencias' });
  }
});

// GET /competencias/admin - competencias que el usuario puede administrar
/**
 * @swagger
 * /api/competencias/admin:
 *   get:
 *     summary: Lista competencias administrables por el usuario
 *     tags: [Competencias]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lista de competencias
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       500:
 *         description: Error del servidor
 */
router.get('/admin', 
  verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const uid = req.user.uid;
    const rol = req.user.rol;

    let competencias;

    if (rol === 'admin') {
      competencias = await Competencia.find({}, 'nombre _id tipo estado fechaInicio fechaFin organizacion createdAt updatedAt').populate('organizacion', 'nombre').lean();
    } else {
      competencias = await Competencia.find({
        $or: [
          { creadoPor: uid },
          { administradores: uid }
        ]
      }, 'nombre _id tipo estado fechaInicio fechaFin organizacion createdAt updatedAt').populate('organizacion', 'nombre').lean();
    }

    res.status(200).json(competencias);
  } catch (error) {
    console.error('Error al obtener competencias administrables:', error);
    res.status(500).json({ message: 'Error al obtener competencias administrables' });
  }
});

// Obtener competencia por ID (público)
/**
 * @swagger
 * /api/competencias/{id}:
 *   get:
 *     summary: Obtiene una competencia por ID
 *     tags: [Competencias]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Competencia encontrada (incluye esAdmin si autenticado)
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
router.get( '/:id',
  validarObjectId,
  async (req, res, next) => {
    try {
      const competencia = await Competencia.findById(req.params.id).populate('organizacion', 'nombre').lean();
      if (!competencia) return res.status(404).json({ error: 'Competencia no encontrada' });

      if (!req.user) {
        // usuario no autenticado, devuelve sin esAdmin
        return res.json({ ...competencia, esAdmin: false });
      }

      // para verificar permisos, reutilizás la lógica del middleware:
      const usuarioId = req.user.uid;
      const rolGlobal = req.user.rol;
      const esCreador = competencia.creadoPor?.toString() === usuarioId;
      const esAdminEntidad = competencia.administradores?.some(adminId => adminId.toString() === usuarioId);
      const esAdmin = rolGlobal === 'admin' || esCreador || esAdminEntidad;

      return res.json({ ...competencia, esAdmin });
    } catch (error) {
      next(error);
    }
  }
);

const responderAlta = (res, error) => {
  if (error.status) return res.status(error.status).json({ message: error.message, codigo: error.codigo });
  console.error('Error en el alta guiada:', error);
  return res.status(500).json({ message: 'No se pudo completar. No se guardó nada: probá de nuevo.' });
};

/**
 * @swagger
 * /api/competencias/{id}/alta-guiada:
 *   get:
 *     summary: Datos para abrir otra temporada de una liga (formato anterior, equipos y divisiones)
 *     tags: [Competencias]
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
 *         description: Liga, temporada anterior y equipos que ya la jugaron
 *       403:
 *         description: Sin permiso para gestionar la liga
 * /api/competencias/alta-guiada:
 *   post:
 *     summary: Crea de una vez liga (opcional), temporada, fases, equipos y partidos
 *     description: Todo o nada. Los equipos que ya jugaron la liga entran directo; los demás reciben una solicitud.
 *     tags: [Competencias]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       201:
 *         description: Temporada creada
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       403:
 *         description: Sin permiso, o hay equipos sin verificar
 *       409:
 *         description: Ya existe una temporada o liga con ese nombre
 */
router.get('/:id/alta-guiada', validarObjectId, verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    res.json(await datosParaAlta({ competenciaId: req.params.id, usuarioId: req.user.uid, rolGlobal: req.user.rol }));
  } catch (error) {
    responderAlta(res, error);
  }
});

router.post('/alta-guiada', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    res.status(201).json(await crearAltaGuiada({ body: req.body, usuarioId: req.user.uid, rolGlobal: req.user.rol }));
  } catch (error) {
    responderAlta(res, error);
  }
});

// GET /competencias/:id/detalle — árbol completo en 1 request (reemplaza loadAll N+1)
router.get(
  '/:id/detalle',
  validarObjectId,
  async (req, res) => {
    try {
      const { id } = req.params;

      const competencia = await Competencia.findById(id)
        .populate('organizacion', 'nombre')
        .populate('certamen', 'nombre')
        .populate('administradores', 'email nombre')
        .lean();
      if (!competencia) return res.status(404).json({ error: 'Competencia no encontrada' });

      // La ruta es pública: el usuario sale del token, si vino.
      const solicitante = await usuarioOpcional(req);
      const esAdmin = Boolean(solicitante) && (
        solicitante.rol === 'admin' ||
        String(competencia.creadoPor || '') === solicitante.uid ||
        (competencia.administradores || []).some((a) => String(a?._id || a) === solicitante.uid)
      );
      competencia.administradores = await administradoresVisibles('competencia', competencia, solicitante);

      const temporadas = await Temporada.find({ competencia: id }).sort({ createdAt: 1 }).populate('ganador', 'nombre escudo').lean();
      const temporadaIds = temporadas.map((t) => t._id);

      const [fases, ptsTemporada] = await Promise.all([
        Fase.find({ temporada: { $in: temporadaIds } }).sort({ orden: 1, createdAt: 1 }).lean(),
        // Quien se bajó antes de empezar no figura en la temporada.
        ParticipacionTemporada.find({ temporada: { $in: temporadaIds }, estado: { $ne: 'baja' } })
          .populate('equipo', 'nombre escudo')
          .lean(),
      ]);

      const faseIds = fases.map((f) => f._id);
      const pfFase = await ParticipacionFase.find({ fase: { $in: faseIds } })
        .populate({ path: 'participacionTemporada', populate: { path: 'equipo', select: 'nombre escudo' } })
        .lean();

      // Grouping
      const fasesByTemporada = {};
      for (const f of fases) {
        const tId = f.temporada.toString();
        if (!fasesByTemporada[tId]) fasesByTemporada[tId] = [];
        fasesByTemporada[tId].push(f);
      }

      const ptsByTemporada = {};
      for (const pt of ptsTemporada) {
        const tId = pt.temporada.toString();
        if (!ptsByTemporada[tId]) ptsByTemporada[tId] = [];
        ptsByTemporada[tId].push(pt);
      }

      const pfByFase = {};
      for (const pf of pfFase) {
        const fId = pf.fase.toString();
        if (!pfByFase[fId]) pfByFase[fId] = [];
        pfByFase[fId].push(pf);
      }

      const temporadasConDatos = temporadas.map((t) => {
        const tId = t._id.toString();
        const fasesDeTemporada = (fasesByTemporada[tId] || []).map((f) => ({
          ...f,
          participaciones: pfByFase[f._id.toString()] || [],
        }));
        return {
          ...t,
          participaciones: ptsByTemporada[tId] || [],
          fases: fasesDeTemporada,
        };
      });

      res.json({
        ...competencia,
        esAdmin,
        // Si ya tiene algo cargado, modalidad, categoría y ranking no se cambian más.
        tiene: await queTieneCompetencia(id),
        temporadas: temporadasConDatos,
      });
    } catch (error) {
      res.status(500).json({ error: 'Error al obtener detalle de competencia' });
    }
  }
);

// Crear competencia (solo usuario autenticado)
/**
 * @swagger
 * /api/competencias:
 *   post:
 *     summary: Crea una nueva competencia
 *     tags: [Competencias]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/Competencia'
 *     responses:
 *       201:
 *         description: Competencia creada
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 */
router.post( '/',
  verificarToken,
  cargarRolDesdeBD,
  async (req, res) => {
    try {
      // De qué certamen es se elige por /api/certamenes, que además ubica sus temporadas.
      const { nombre, certamen, ...datosCompetencia } = req.body;

      const organizacion = await Organizacion.findById(datosCompetencia.organizacion).lean();

      if (!organizacion) {
        return res.status(404).json({ error: 'Organización no encontrada' });
      }

      const puedeCrear = await hasOrgPermission({
        organizacionId: String(organizacion._id), usuarioId: req.user.uid, rolGlobal: req.user.rol, permission: 'events.create',
      });

      if (!puedeCrear) {
        return res.status(403).json({ error: 'No tienes permisos para crear una competencia en esta organización' });
      }

      const nueva = new Competencia({
        ...datosCompetencia,
        creadoPor: req.user.uid,
        administradores: [req.user.uid],
      });

      const guardada = await nueva.save();
      res.status(201).json(guardada);
    } catch (error) {
      res.status(400).json({ error: error.message || 'Error al crear competencia' });
    }
  }
);

// Actualizar competencia (solo admins o creadores)
/**
 * @swagger
 * /api/competencias/{id}:
 *   put:
 *     summary: Actualiza una competencia existente
 *     tags: [Competencias]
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
 *             $ref: '#/components/schemas/Competencia'
 *     responses:
 *       200:
 *         description: Actualizada
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 */
router.put( '/:id',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  esAdminDeEntidad(Competencia, 'competencia'),
  async (req, res) => {
    try {
      // Quién la administra se cambia por su ruta, y a qué organización pertenece no se edita acá:
      // si no, quien organiza una competencia podría sumar gente o llevársela.
      const protegidos = ['certamen', ...(req.user.rol === 'admin' ? [] : ['administradores', 'organizacion'])];
      Object.assign(req.competencia, sinCamposProtegidos(req.body, protegidos));
      await exigirCambioPermitido(req.competencia);
      const actualizada = await req.competencia.save();
      res.json(actualizada);
    } catch (error) {
      res.status(error.status ?? 400).json({ error: error.status ? error.message : 'Error al actualizar competencia' });
    }
  }
);

/**
 * @swagger
 * /api/competencias/{id}/administradores:
 *   get:
 *     summary: Lista administradores de una competencia
 *     tags: [Competencias]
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
router.get( '/:id/administradores',
  verificarEntidad(Competencia, 'id', 'competencia'),
  async (req, res) => {
    try {
      await req.competencia.populate('administradores', 'email nombre');
      res.status(200).json({
        administradores: await administradoresVisibles('competencia', req.competencia, await usuarioOpcional(req)),
      });
    } catch (error) {
      console.error('Error al obtener administradores:', error);
      res.status(500).json({ message: 'Error al obtener administradores' });
    }
  }
);

/**
 * @swagger
 * /api/competencias/{id}/administradores:
 *   post:
 *     summary: Agrega un administrador a una competencia
 *     tags: [Competencias]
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
router.post( '/:id/administradores',
  verificarToken,
  cargarRolDesdeBD,
  verificarEntidad(Competencia, 'id', 'competencia'),
  async (req, res) => {
    try {
      const uid = req.user.uid;
      const competencia = req.competencia;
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

      if (!(await puedeSumarGenteACompetencia({ competenciaId: req.params.id, usuarioId: uid, rolGlobal: req.user.rol }))) {
        return res.status(403).json({ message: 'Sólo quien administra la organización puede sumar o sacar gente' });
      }

      if (!competencia.administradores) {
        competencia.administradores = [];
      }

      if (!competencia.administradores.some((a) => a.toString() === usuarioAdminId)) {
        competencia.administradores.push(usuarioAdminId);
        await competencia.save();
      }

      await competencia.populate('administradores', 'email nombre');

      res.status(200).json({ administradores: competencia.administradores });
    } catch (error) {
      console.error('Error al agregar administrador:', error);
      res.status(500).json({ message: 'Error al agregar administrador' });
    }
  }
);

/**
 * @swagger
 * /api/competencias/{id}/administradores/{adminUid}:
 *   delete:
 *     summary: Quita un administrador de una competencia
 *     tags: [Competencias]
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
router.delete( '/:id/administradores/:adminUid',
  verificarToken,
  cargarRolDesdeBD,
  verificarEntidad(Competencia, 'id', 'competencia'),
  async (req, res) => {
    try {
      const uid = req.user.uid;
      const competencia = req.competencia;
      const { adminUid } = req.params;

      if (!(await puedeSumarGenteACompetencia({ competenciaId: req.params.id, usuarioId: uid, rolGlobal: req.user.rol }))) {
        return res.status(403).json({ message: 'Sólo quien administra la organización puede sumar o sacar gente' });
      }

      if (competencia.administradores && competencia.administradores.length > 0) {
        competencia.administradores = competencia.administradores.filter(
          (a) => a.toString() !== adminUid
        );
        await competencia.save();
      }

      await competencia.populate('administradores', 'email nombre');
      res.status(200).json({ administradores: competencia.administradores || [] });
    } catch (error) {
      console.error('Error al quitar administrador:', error);
      res.status(500).json({ message: 'Error al quitar administrador' });
    }
  }
);

// Eliminar competencia (solo admins o creadores)
/**
 * @swagger
 * /api/competencias/{id}:
 *   delete:
 *     summary: Elimina una competencia
 *     tags: [Competencias]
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
  esAdminDeEntidad(Competencia, 'competencia'),
  async (req, res) => {
    try {
      if (!(await puedeSumarGenteACompetencia({ competenciaId: req.params.id, usuarioId: req.user.uid, rolGlobal: req.user.rol }))) {
        return res.status(403).json({ message: 'Sólo quien administra la organización puede borrar una competencia' });
      }
      await borrarCompetencia(req.competencia._id);
      res.json({ mensaje: 'Competencia eliminada correctamente' });
    } catch (error) {
      res.status(error.status ?? 400).json({ error: error.status ? error.message : 'Error al eliminar competencia' });
    }
  }
);

export default router;
