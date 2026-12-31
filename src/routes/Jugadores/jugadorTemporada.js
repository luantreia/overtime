import { sinCamposProtegidos } from '../../utils/camposProtegidos.js';
import express from 'express';
import { requierePermisoInscripcion, contextoDeParticipacionTemporada, contextoDeJugadorTemporada } from '../../middleware/permisosInscripcion.js';
import { regexBusqueda } from '../../utils/escapeRegex.js';
import JugadorTemporada from '../../models/Jugador/JugadorTemporada.js';
import JugadorCompetencia from '../../models/Jugador/JugadorCompetencia.js';
import ParticipacionTemporada from '../../models/Equipo/ParticipacionTemporada.js';
import verificarToken from '../../middleware/authMiddleware.js';
import JugadorEquipo from '../../models/Jugador/JugadorEquipo.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import mongoose from 'mongoose';
import { ListaError, listasDelEquipo, mandarLista } from '../../services/listaBuenaFeService.js';
import { temporadasDeSusEquipos } from '../../services/temporadasDeSusEquipos.js';
import Equipo from '../../models/Equipo/Equipo.js';
import Temporada from '../../models/Competencia/Temporada.js';
import {
  jugadorElegiblePorCategoria,
  categoriaRestringe,
} from '../../services/categoriaElegibilidadService.js';

const router = express.Router();

// Va ANTES de `/:id`: si no, Express toma "temporadas-jugador" como id y validarObjectId responde 400.
// GET /api/jugador-temporada/temporadas-jugador?jugador=...
router.get('/temporadas-jugador', async (req, res) => {
  try {
    const { jugador } = req.query;
    if (!jugador) return res.status(400).json({ error: 'Falta el parámetro jugador' });

    // Buscar todas las JugadorTemporada del jugador
    const jugadorTemporadas = await JugadorTemporada.find({ jugador })
      .populate({
        path: 'participacionTemporada',
        populate: {
          path: 'temporada',
          populate: {
            path: 'competencia',
            select: 'nombre modalidad categoria organizacion'
          }
        }
      })
      .populate({
        path: 'jugadorEquipo',
        populate: {
          path: 'equipo',
          select: 'nombre'
        }
      })
      .lean();

    // Transformar los datos para el frontend
    const temporadasFormateadas = jugadorTemporadas.map(jt => {
      const participacionTemporada = jt.participacionTemporada;
      const temporada = participacionTemporada?.temporada;
      const competencia = temporada?.competencia;
      const equipo = jt.jugadorEquipo?.equipo;

      if (!temporada || !competencia || !equipo) return null;

      return {
        id: temporada._id,
        nombre: temporada.nombre,
        descripcion: temporada.descripcion,
        fechaInicio: temporada.fechaInicio,
        fechaFin: temporada.fechaFin,
        finalizada: temporada.estado === 'finalizada',
        enLista: true,
        competencia: {
          id: competencia._id,
          nombre: competencia.nombre,
          modalidad: competencia.modalidad,
          categoria: competencia.categoria,
        },
        equipo: {
          id: equipo._id,
          nombre: equipo.nombre,
        },
        estado: jt.estado,
        rol: jt.rol,
      };
    }).filter(Boolean); // Remover nulls

    const yaListadas = jugadorTemporadas.map((jt) => jt.participacionTemporada?._id).filter(Boolean);
    res.json([...temporadasFormateadas, ...(await temporadasDeSusEquipos(jugador, yaListadas))]);
  } catch (error) {
    console.error('Error obteniendo temporadas del jugador:', error);
    res.status(500).json({ error: 'Error al obtener temporadas' });
  }
});

/**
 * @swagger
 * tags:
 *   name: JugadorTemporada
 *   description: Gestión de la relación entre jugadores y temporadas
 */

/**
 * @swagger
 * components:
 *   schemas:
 *     JugadorTemporada:
 *       type: object
 *       required:
 *         - jugadorEquipo
 *         - participacionTemporada
 *         - estado
 *         - rol
 *       properties:
 *         _id:
 *           type: string
 *           description: ID único de la relación jugador-temporada
 *         jugadorEquipo:
 *           type: string
 *           description: Referencia al jugador en el equipo
 *         participacionTemporada:
 *           type: string
 *           description: Referencia a la participación en la temporada
 *         estado:
 *           type: string
 *           enum: [activo, inactivo, lesionado, suspendido]
 *           description: Estado del jugador en la temporada
 *         rol:
 *           type: string
 *           description: Rol del jugador en el equipo durante la temporada
 *         jugador:
 *           type: string
 *           description: Referencia al jugador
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
 *         jugadorEquipo: 5f8d0f3b5d7a8e4c3c8d4f5b
 *         participacionTemporada: 5f8d0f3b5d7a8e4c3c8d4f5c
 *         estado: "activo"
 *         rol: "delantero"
 *         jugador: 5f8d0f3b5d7a8e4c3c8d4f5d
 *         creadoPor: "auth0|1234567890"
 *         createdAt: "2023-01-15T10:30:00.000Z"
 *         updatedAt: "2023-01-15T10:30:00.000Z"
 */

const conErrores = (accion) => async (req, res) => {
  try {
    res.json(await accion(req, { uid: req.user.uid, rol: req.user.rol }));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    console.error('Error en la lista de buena fe:', error);
    return res.status(500).json({ message: 'No pudimos guardar la lista. Probá de nuevo.' });
  }
};

/**
 * @swagger
 * /api/jugador-temporada/listas:
 *   get:
 *     summary: Temporadas sin terminar de un equipo, con el estado de su lista de buena fe
 *     tags: [JugadorTemporada]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: equipo, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Lista (vacía si la persona no administra el equipo) }
 */
router.get('/listas', verificarToken, cargarRolDesdeBD, conErrores(async (req, quien) => (
  mongoose.Types.ObjectId.isValid(req.query.equipo) ? listasDelEquipo({ equipoId: String(req.query.equipo), ...quien }) : [])));

/**
 * @swagger
 * /api/jugador-temporada/lote:
 *   post:
 *     summary: Anota varios jugadores de una vez
 *     description: Si lo pide quien organiza, quedan anotados. Si lo pide el equipo, queda una sola solicitud para la organización.
 *     tags: [JugadorTemporada]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: "{ cantidad, pendiente }" }
 */
router.post('/lote', verificarToken, cargarRolDesdeBD, conErrores((req, quien) => {
  const { participacionTemporada, jugadoresEquipo } = req.body ?? {};
  const ids = [participacionTemporada, ...(Array.isArray(jugadoresEquipo) ? jugadoresEquipo : [])];
  if (!ids.every((id) => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id))) {
    throw new ListaError(400, 'Faltan datos para armar la lista.');
  }
  return mandarLista({ participacionId: participacionTemporada, contratoIds: jugadoresEquipo, ...quien });
}));

// Helper para obtener competencia desde participacionTemporada
export async function obtenerCompetenciaDesdeParticipacionTemporada(participacionTemporadaId) {
  const participacion = await ParticipacionTemporada.findById(participacionTemporadaId).populate('temporada');

  if (!participacion?.temporada?.competencia) {
    return null;
  }

  return participacion.temporada.competencia;
}

function sanitizarCamposString(obj, campos) {
  campos.forEach(campo => {
    if (obj[campo]) {
      obj[campo] = Array.isArray(obj[campo]) ? obj[campo][0] : obj[campo];
    }
  });
}

/**
 * @swagger
 * /api/jugador-temporada:
 *   get:
 *     summary: Obtiene las relaciones jugador-temporada
 *     description: |
 *       Retorna una lista de relaciones entre jugadores y temporadas.
 *       Permite filtrar por jugadorCompetencia y/o participacionTemporada.
 *     tags: [JugadorTemporada]
 *     parameters:
 *       - in: query
 *         name: jugadorCompetencia
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID de la relación jugador-competencia para filtrar
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5b
 *       - in: query
 *         name: participacionTemporada
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID de la participación en temporada para filtrar
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5c
 *     responses:
 *       200:
 *         description: Lista de relaciones jugador-temporada obtenida exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/JugadorTemporada'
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
    const filtro = {};
    if (req.query.jugadorCompetencia) filtro.jugadorCompetencia = req.query.jugadorCompetencia;
    if (req.query.participacionTemporada) filtro.participacionTemporada = req.query.participacionTemporada;

    const items = await JugadorTemporada.find(filtro)
      .populate({
        path: 'jugadorEquipo',
        populate: {
          path: 'jugador',
          select: 'nombre tag alias genero foto',
        },
      })
      .lean();

    res.json(items);
  } catch (err) {
    console.error('Error en GET jugador-temporada:', err);
    res.status(500).json({ error: 'Error al obtener datos' });
  }
});

/**
 * @swagger
 * /api/jugador-temporada/opciones:
 *   get:
 *     summary: Opciones de JugadorEquipo para una ParticipacionTemporada
 *     description: Lista JugadorEquipo del equipo de la ParticipacionTemporada indicada, excluyendo los ya asignados en esa ParticipacionTemporada.
 *     tags: [JugadorTemporada]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: participacionTemporada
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
// Quien puede anotar en la lista (equipo u organización de la competencia) puede ver a quién anotar.
router.get('/opciones', verificarToken, cargarRolDesdeBD,
  requierePermisoInscripcion((req) => contextoDeParticipacionTemporada(req.query.participacionTemporada)),
  async (req, res) => {
  try {
    const { participacionTemporada, q } = req.query;
    if (!participacionTemporada || !mongoose.Types.ObjectId.isValid(participacionTemporada)) {
      return res.status(400).json({ message: 'participacionTemporada inválida' });
    }

    const pt = await ParticipacionTemporada.findById(participacionTemporada)
      .populate('equipo', 'nombre')
      .populate('temporada', 'fechaInicio fechaFin');
    if (!pt) return res.status(404).json({ message: 'ParticipacionTemporada no encontrada' });

    const equipo = pt.equipo;

    // Jugadores ya asignados en esta PT
    const asignados = await JugadorTemporada.find({ participacionTemporada }).select('jugadorEquipo').lean();
    const usados = new Set(asignados.map(jt => jt.jugadorEquipo?.toString()));

    // Jugadores del equipo cuyo contrato nunca fue inválido (pendiente/rechazado/cancelado no cuentan)
    // y cuyo rango desde/hasta se solapa con la temporada — no exigimos estado==='aceptado' a secas:
    // un contrato 'baja' sigue siendo candidato legítimo si su ventana de fechas corresponde a esta
    // temporada (p.ej. temporadas viejas ya finalizadas). La fecha decide, no el estado.
    const temporadaInicio = pt.temporada?.fechaInicio ? new Date(pt.temporada.fechaInicio) : null;
    const temporadaFin = pt.temporada?.fechaFin ? new Date(pt.temporada.fechaFin) : null;

    const filtroJE = { equipo: equipo._id, estado: { $nin: ['pendiente', 'rechazado', 'cancelado'] } };
    const condicionesFecha = [];
    if (temporadaFin) condicionesFecha.push({ $or: [{ desde: null }, { desde: { $exists: false } }, { desde: { $lte: temporadaFin } }] });
    if (temporadaInicio) condicionesFecha.push({ $or: [{ hasta: null }, { hasta: { $exists: false } }, { hasta: { $gte: temporadaInicio } }] });
    if (condicionesFecha.length) filtroJE.$and = condicionesFecha;

    let queryJE = JugadorEquipo.find(filtroJE)
      .populate('jugador', 'nombre tag alias foto nacionalidad genero')
      .sort({ 'jugador.nombre': 1 })
      .lean();
    const lista = await queryJE;

    // Categoría de la competencia dueña de esta temporada. En 'Masculino' y 'Femenino'
    // marca a quién no corresponde anotar; en 'Mixto' y 'Libre' no marca a nadie.
    //
    // Se marcan, NO se ocultan: si el jugador desaparece de la lista, quien la carga no
    // tiene forma de saber si es un problema de categoría, de contrato o de que se
    // olvidó de darlo de alta. Que la UI lo muestre deshabilitado y con el motivo.
    const temporadaConCompetencia = await Temporada.findById(pt.temporada?._id || pt.temporada)
      .populate('competencia', 'categoria')
      .select('competencia')
      .lean();
    const categoria = temporadaConCompetencia?.competencia?.categoria ?? null;
    const restringe = categoriaRestringe(categoria);

    let opciones = lista
      .filter(je => je?._id && !usados.has(je._id.toString()))
      .map(je => {
        const elegible = !restringe || jugadorElegiblePorCategoria(categoria, je.jugador?.genero);
        return {
          _id: je._id,
          jugador: je.jugador ? { _id: je.jugador._id, nombre: je.jugador.nombre, alias: je.jugador.alias, foto: je.jugador.foto, nacionalidad: je.jugador.nacionalidad, genero: je.jugador.genero } : null,
          rol: je.rol,
          estado: je.estado,
          hasta: je.hasta,
          categoriaCompetencia: categoria,
          elegible,
          motivoNoElegible: elegible ? null : `La competencia es de categoría ${categoria}`,
        };
      });

    if (q) {
      const regex = regexBusqueda(q);
      opciones = opciones.filter(o => (o.jugador?.nombre && regex.test(o.jugador.nombre)) || (o.jugador?.alias && regex.test(o.jugador.alias)));
    }

    return res.json(opciones);
  } catch (error) {
    console.error('Error en GET /jugador-temporada/opciones:', error);
    res.status(500).json({ message: 'Error al obtener opciones', error: error.message });
  }
});


/**
 * @swagger
 * /api/jugador-temporada/{id}:
 *   get:
 *     summary: Obtiene una relación jugador-temporada por su ID
 *     description: |
 *       Retorna los detalles de una relación específica entre un jugador y una temporada.
 *     tags: [JugadorTemporada]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID de la relación jugador-temporada a obtener
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5a
 *     responses:
 *       200:
 *         description: Relación jugador-temporada encontrada
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/JugadorTemporada'
 *       400:
 *         description: ID inválido o con formato incorrecto
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             example:
 *               message: "ID inválido"
 *               error: "Cast to ObjectId failed for value \"invalid-id\" at path \"_id\" for model \"JugadorTemporada\""
 *       404:
 *         description: No se encontró la relación con el ID proporcionado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             example:
 *               error: "No encontrado"
 *       500:
 *         description: Error del servidor al obtener los datos
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/:id', validarObjectId, async (req, res) => {
  try {
    const item = await JugadorTemporada.findById(req.params.id).lean();
    if (!item) return res.status(404).json({ error: 'No encontrado' });
    res.json(item);
  } catch {
    res.status(500).json({ error: 'Error al obtener' });
  }
});

/**
 * @swagger
 * /api/jugador-temporada:
 *   post:
 *     summary: Crea una nueva relación jugador-temporada
 *     description: |
 *       Crea una nueva relación entre un jugador y una temporada.
 *       Requiere autenticación y permisos de administrador.
 *     tags: [JugadorTemporada]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - jugadorEquipo
 *               - participacionTemporada
 *               - estado
 *               - rol
 *             properties:
 *               jugadorEquipo:
 *                 type: string
 *                 format: ObjectId
 *                 description: ID de la relación jugador-equipo
 *                 example: 5f8d0f3b5d7a8e4c3c8d4f5b
 *               participacionTemporada:
 *                 type: string
 *                 format: ObjectId
 *                 description: ID de la participación en la temporada
 *                 example: 5f8d0f3b5d7a8e4c3c8d4f5c
 *               estado:
 *                 type: string
 *                 enum: [activo, inactivo, lesionado, suspendido]
 *                 description: Estado del jugador en la temporada
 *                 example: activo
 *               rol:
 *                 type: string
 *                 description: Rol del jugador en el equipo durante la temporada
 *                 example: delantero
 *     responses:
 *       201:
 *         description: Relación jugador-temporada creada exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/JugadorTemporada'
 *       400:
 *         description: Datos de entrada inválidos o faltantes
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             example:
 *               error: "jugador y participacionTemporada son requeridos"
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
 *         description: Error del servidor al crear la relación
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.post('/', verificarToken, cargarRolDesdeBD,
  // El equipo no se anota solo: manda su lista con /lote y la aprueba la organización.
  requierePermisoInscripcion((req) => contextoDeParticipacionTemporada(req.body?.participacionTemporada), { soloCompetencia: true }),
  async (req, res) => {
  try {

    sanitizarCamposString(req.body, ['estado', 'rol']);


    const { jugadorEquipo, participacionTemporada, estado, rol, numeroCamiseta } = req.body;

    if (!jugadorEquipo || !participacionTemporada) {
      return res.status(400).json({ error: 'jugador y participacionTemporada son requeridos' });
    }
    // Buscar jugadorEquipo y extraer jugador
    const jugadorEquipoDoc = await JugadorEquipo.findById(jugadorEquipo).select('jugador');
    console.log('JugadorEquipo encontrado:', jugadorEquipoDoc);
    if (!jugadorEquipoDoc) {
      return res.status(400).json({ error: 'jugadorEquipo no válido o no encontrado' });
    }
    const jugador = jugadorEquipoDoc.jugador;

    // Obtener competencia desde participacionTemporada
    const competenciaId = await obtenerCompetenciaDesdeParticipacionTemporada(participacionTemporada);
    console.log('Competencia obtenida:', competenciaId); 
    if (!competenciaId) {
      return res.status(400).json({ error: 'No se pudo obtener la competencia desde la participación' });
    }

    // Crear o reutilizar JugadorCompetencia
    const jugadorCompetencia = await JugadorCompetencia.findOneAndUpdate(
      { jugador, competencia: competenciaId },
      { jugador, competencia: competenciaId },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );


    // Crear nuevo JugadorTemporada
    const nuevo = new JugadorTemporada({
      jugadorEquipo,
      participacionTemporada,
      estado,
      rol,
      numeroCamiseta,
      jugador: jugadorEquipoDoc.jugador,
      creadoPor: req.user.uid,
    });

    const guardado = await nuevo.save();

    res.status(201).json(guardado);
  } catch (err) {
    console.error('Error en POST jugador-temporada:', err);
    res.status(400).json({ error: err.message });
  }
});

/**
 * @swagger
 * /api/jugador-temporada/{id}:
 *   put:
 *     summary: Actualiza una relación jugador-temporada existente
 *     description: |
 *       Actualiza los campos de una relación existente entre un jugador y una temporada.
 *       Requiere autenticación y permisos de administrador.
 *     tags: [JugadorTemporada]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID de la relación jugador-temporada a actualizar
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
 *                 enum: [activo, inactivo, lesionado, suspendido]
 *                 description: Estado actualizado del jugador en la temporada
 *                 example: lesionado
 *               rol:
 *                 type: string
 *                 description: Rol actualizado del jugador en el equipo durante la temporada
 *                 example: suplente
 *     responses:
 *       200:
 *         description: Relación jugador-temporada actualizada exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/JugadorTemporada'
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
 *         description: No se encontró la relación con el ID proporcionado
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
router.put('/:id', validarObjectId, verificarToken, cargarRolDesdeBD,
  requierePermisoInscripcion((req) => contextoDeJugadorTemporada(req.params.id), { soloCompetencia: true }),
  async (req, res) => {
  try {
    const item = await JugadorTemporada.findById(req.params.id);
    if (!item) return res.status(404).json({ error: 'No encontrado' });

    sanitizarCamposString(req.body, ['estado', 'rol']);
    Object.assign(item, sinCamposProtegidos(req.body, ['jugador', 'jugadorEquipo', 'participacionTemporada']));

    const actualizado = await item.save();
    res.json(actualizado);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * @swagger
 * /api/jugador-temporada/{id}:
 *   delete:
 *     summary: Elimina una relación jugador-temporada
 *     description: |
 *       Elimina permanentemente una relación entre un jugador y una temporada.
 *       Requiere autenticación y permisos de administrador.
 *     tags: [JugadorTemporada]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *         description: ID de la relación jugador-temporada a eliminar
 *         example: 5f8d0f3b5d7a8e4c3c8d4f5a
 *     responses:
 *       200:
 *         description: Relación jugador-temporada eliminada exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 mensaje:
 *                   type: string
 *                   example: "Eliminado"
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
 *         description: No se encontró la relación con el ID proporcionado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       500:
 *         description: Error del servidor al eliminar la relación
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.delete('/:id', validarObjectId, verificarToken, cargarRolDesdeBD,
  requierePermisoInscripcion((req) => contextoDeJugadorTemporada(req.params.id), { soloCompetencia: true }),
  async (req, res) => {
  try {
    const item = await JugadorTemporada.findById(req.params.id);
    if (!item) return res.status(404).json({ error: 'No encontrado' });

    await item.deleteOne();
    res.json({ mensaje: 'Eliminado' });
  } catch {
    res.status(500).json({ error: 'Error al eliminar' });
  }
});


export default router;
