import { sinCamposProtegidos } from '../../utils/camposProtegidos.js';
import express from 'express';
import Fase from '../../models/Competencia/Fase.js';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { esAdminDeEntidad } from '../../middleware/esAdminDeEntidad.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import ParticipacionFase from '../../models/Equipo/ParticipacionFase.js';
import Partido from '../../models/Partido/Partido.js';
import { generarRoundRobinPorDivision } from '../../utils/fixtureGenerator.js';
import EquipoPartido from '../../models/Equipo/EquipoPartido.js';
import { generarFixturePorTipo } from '../../utils/generadorFixturePorTipo.js';
import { StandingsService } from '../../services/StandingsService.js';
import { recalcularFase } from '../../services/participacionFaseService.js';
import { requireCompetenciaPermission } from '../../middleware/requireCompetenciaPermission.js';
import { getCompetenciaIdFromTemporada } from '../../services/competenciaPermissionService.js';

const router = express.Router();

/**
 * @swagger
 * tags:
 *   name: Fases
 *   description: Gestión de fases dentro de competencias/temporadas
 */


// Obtener todas las fases (opcionalmente filtrar por temporada)
/**
 * @swagger
 * /api/fases:
 *   get:
 *     summary: Lista fases
 *     description: Permite filtrar por temporada.
 *     tags: [Fases]
 *     parameters:
 *       - in: query
 *         name: temporada
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Lista de fases
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Fase'
 *       500:
 *         description: Error al obtener fases
 */
router.get('/', async (req, res) => {
  try {
    const filter = {};
    if (req.query.temporada) {
      filter.temporada = req.query.temporada;
    }

    const fases = await Fase.find(filter).populate('temporada', 'nombre').lean();
    res.json(fases);
  } catch (error) {
    console.error('Error al obtener fases:', error);
    res.status(500).json({ error: 'Error al obtener fases' });
  }
});

// Generar fixture para una fase (solo admins de la fase)
/**
 * @swagger
 * /api/fases/{id}/generar-fixture:
 *   post:
 *     summary: Genera el fixture de la fase
 *     tags: [Fases]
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
 *       201:
 *         description: Fixture generado con éxito
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error al generar fixture
 */
// Fases con un fixture generándose ahora mismo (ver lock en el handler).
const fixturesEnCurso = new Set();

router.post(
  '/:id/generar-fixture',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  esAdminDeEntidad(Fase, 'fase'),
  async (req, res) => {
    let liberarLock = () => {};
    try {
      const faseId = req.params.id;

      // Obtenemos fase + temporada + competencia
      const fase = await Fase.findById(faseId)
        .populate({
          path: 'temporada',
          populate: {
            path: 'competencia',
          },
        });

      if (!fase) {
        return res.status(404).json({ error: 'Fase no encontrada' });
      }

      const competencia = fase?.temporada?.competencia;

      if (!competencia) {
        return res.status(404).json({ error: 'No se pudo obtener la competencia desde la fase' });
      }

      const categoria = competencia.categoria;
      const modalidad = competencia.modalidad;

      if (!categoria || !modalidad) {
        return res.status(400).json({
          error: 'La competencia no tiene definida categoría o modalidad',
        });
      }

      const participaciones = await ParticipacionFase.find({ fase: faseId })
        .populate({
          path: 'participacionTemporada',
          populate: {
            path: 'equipo',
            select: 'nombre escudo tipo pais', // opcional
          },
        })
        .lean();

      // Lock por fase: el chequeo "ya existen partidos" + insertMany no es atómico, y un doble
      // clic (o dos pestañas) generaba el fixture dos veces. Una transacción no alcanza (con
      // snapshot isolation las dos ven 0 partidos). El backend corre en una sola instancia, así
      // que alcanza con un lock en memoria; si algún día escala horizontalmente, pasar a un
      // flag atómico en Fase.
      if (fixturesEnCurso.has(String(faseId))) {
        return res.status(409).json({ error: 'Ya se está generando el fixture de esta fase. Esperá unos segundos.' });
      }
      fixturesEnCurso.add(String(faseId));
      liberarLock = () => fixturesEnCurso.delete(String(faseId));

      // Verificar si ya existen partidos para evitar duplicados accidentales
      const partidosExistentes = await Partido.countDocuments({ fase: faseId });
      if (partidosExistentes > 0) {
        return res.status(400).json({ 
          error: 'Ya existen partidos en esta fase. Por favor, elimínalos manualmente antes de volver a generar el fixture para evitar duplicados.' 
        });
      }

      if (participaciones.length < 2) {
        return res.status(400).json({
          error: 'Se necesitan al menos 2 equipos para generar partidos',
        });
      }

      // Datos base para cada partido
      const datosBase = {
        competencia: competencia._id,
        temporada: fase.temporada?._id,
        fase: faseId,
        estado: 'programado',
        creadoPor: req.user.uid,
        categoria,
        modalidad,
        fecha: new Date(), // Fecha por defecto, se puede ajustar
      };

      let partidos;
      try {
        partidos = generarFixturePorTipo(fase, participaciones, datosBase);
      } catch (errorTipo) {
        if (errorTipo.status === 422) {
          return res.status(422).json({ error: errorTipo.message, codigo: errorTipo.codigo, detalle: errorTipo.tipo });
        }
        throw errorTipo;
      }

      // Validación de estructura de partidos antes de guardar
      const partidosValidos = partidos.filter(p =>
        (p.equipoLocal || p.equipoVisitante || p.llave) && p.fecha && p.categoria && p.modalidad
      );

      if (partidosValidos.length === 0) {
        return res.status(400).json({ error: 'No se generaron partidos válidos' });
      }

      const partidosGuardados = await Partido.insertMany(partidosValidos);

      // Si falla la creación de EquipoPartido a mitad de camino, se borra lo insertado: antes
      // quedaban partidos sin EquipoPartido y el chequeo de arriba impedía regenerar.
      try {
      for (const partido of partidosGuardados) {
        const batch = [];
        if (partido.equipoLocal) {
          batch.push({
            partido: partido._id,
            equipo: partido.equipoLocal,
            participacionFase: partido.participacionFaseLocal,
            esLocal: true,
            creadoPor: req.user.uid,
          });
        }
        if (partido.equipoVisitante) {
          batch.push({
            partido: partido._id,
            equipo: partido.equipoVisitante,
            participacionFase: partido.participacionFaseVisitante,
            esLocal: false,
            creadoPor: req.user.uid,
          });
        }
        
        if (batch.length > 0) {
           await EquipoPartido.create(batch);
        }
      }
      } catch (errorEquipos) {
        const ids = partidosGuardados.map((p) => p._id);
        await EquipoPartido.deleteMany({ partido: { $in: ids } }).catch(() => {});
        await Partido.deleteMany({ _id: { $in: ids } }).catch(() => {});
        throw errorEquipos;
      }

      res.status(201).json({
        mensaje: 'Fixture generado con éxito',
        cantidad: partidosGuardados.length,
      });
    } catch (error) {
      console.error('Error generando fixture:', error);
      res.status(500).json({ error: 'Error al generar fixture' });
    } finally {
      liberarLock();
    }
  }
);
// Recalcular estadísticas de una fase
router.post(
  '/:id/recalcular',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  esAdminDeEntidad(Fase, 'fase'),
  async (req, res) => {
    try {
      await recalcularFase(req.params.id);
      res.json({ mensaje: 'Estadísticas de la fase recalculadas correctamente.' });
    } catch (error) {
      console.error('Error al recalcular fase:', error);
      res.status(500).json({ error: error.message || 'Error al recalcular fase' });
    }
  }
);
// Obtener fase por ID
/**
 * @swagger
 * /api/fases/{id}:
 *   get:
 *     summary: Obtiene una fase por ID
 *     tags: [Fases]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Fase obtenida
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Fase'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
router.get('/:id', validarObjectId, async (req, res) => {
  try {
    // Nota: Fase no tiene campo `competencia` (solo `temporada`) — populate('competencia', ...)
    // tiraba StrictPopulateError acá y esta ruta devolvía 500 siempre, para cualquier fase.
    const fase = await Fase.findById(req.params.id).lean();
    if (!fase) return res.status(404).json({ error: 'Fase no encontrada' });
    res.json(fase);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener fase' });
  }
});

/**
 * @swagger
 * /api/fases/{id}/tabla:
 *   get:
 *     summary: Tabla de posiciones de una fase (solo lectura)
 *     tags: [Fases]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: ObjectId }
 *     responses:
 *       200: { description: Posiciones ordenadas, agrupadas por grupo/división }
 *       404: { $ref: '#/components/responses/NotFound' }
 */

/**
 * Tabla de posiciones para consumo de cualquier panel.
 *
 * DELIBERADAMENTE NO llama a `StandingsService.calculateStandings`: ese método recalcula el
 * orden Y ESCRIBE la posición de cada equipo en la base. Colgarlo de un GET significaría que
 * abrir una pantalla muta datos de la competencia, y que dos DTs mirando la tabla al mismo
 * tiempo se pisan entre sí. El recálculo es del organizador; acá sólo se lee lo ya calculado.
 *
 * El orden de respaldo (puntos, luego diferencia) existe para las fases que todavía no fueron
 * recalculadas nunca: sin él, `posicion` es null en todas y la tabla saldría en orden de
 * inserción, que parece un ranking y no lo es.
 */
router.get('/:id/tabla', validarObjectId, async (req, res) => {
  try {
    const fase = await Fase.findById(req.params.id).select('nombre tipo configuracion').lean();
    if (!fase) return res.status(404).json({ error: 'Fase no encontrada' });

    const participaciones = await ParticipacionFase.find({ fase: req.params.id })
      .populate({
        path: 'participacionTemporada',
        select: 'equipo',
        populate: { path: 'equipo', select: 'nombre escudo' },
      })
      .lean();

    const filas = participaciones
      .map((p) => {
        const equipo = p.participacionTemporada?.equipo ?? null;
        return {
          _id: String(p._id),
          equipo: equipo
            ? { _id: String(equipo._id), nombre: equipo.nombre, escudo: equipo.escudo ?? null }
            : null,
          grupo: p.grupo ?? null,
          division: p.division ?? null,
          posicion: p.posicion ?? null,
          puntos: p.puntos ?? 0,
          partidosJugados: p.partidosJugados ?? 0,
          partidosGanados: p.partidosGanados ?? 0,
          partidosEmpatados: p.partidosEmpatados ?? 0,
          partidosPerdidos: p.partidosPerdidos ?? 0,
          diferenciaPuntos: p.diferenciaPuntos ?? 0,
          clasificado: Boolean(p.clasificado),
          eliminado: Boolean(p.eliminado),
        };
      })
      .sort((a, b) => {
        // `posicion` null va al final: es una fase sin recalcular, no un último puesto.
        if (a.posicion !== null && b.posicion !== null && a.posicion !== b.posicion) {
          return a.posicion - b.posicion;
        }
        if (a.posicion === null && b.posicion !== null) return 1;
        if (b.posicion === null && a.posicion !== null) return -1;
        if (b.puntos !== a.puntos) return b.puntos - a.puntos;
        return b.diferenciaPuntos - a.diferenciaPuntos;
      });

    return res.json({
      fase: { _id: String(fase._id), nombre: fase.nombre, tipo: fase.tipo },
      // Si nunca se recalculó, el orden que se devuelve es el de respaldo y conviene decirlo:
      // la UI puede avisar que la tabla es provisoria en vez de presentarla como oficial.
      calculada: filas.some((f) => f.posicion !== null),
      posiciones: filas,
    });
  } catch (error) {
    console.error('Error obteniendo la tabla de posiciones:', error);
    return res.status(500).json({ error: 'Error al obtener la tabla de posiciones' });
  }
});

// Sugerencia (solo lectura) de a qué división debería pasar cada equipo tras una fase de Promoción/Relegación
/**
 * @swagger
 * /api/fases/{id}/sugerencia-divisiones:
 *   get:
 *     summary: Sugiere la división de cada equipo tras una fase de Promoción/Relegación, sin aplicar cambios
 *     tags: [Fases]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Lista de sugerencias por equipo
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
router.get('/:id/sugerencia-divisiones', validarObjectId, async (req, res) => {
  try {
    const sugerencias = await StandingsService.sugerirDivisionesPostPromocion(req.params.id);
    res.json(sugerencias);
  } catch (error) {
    res.status(error.message?.includes('no encontrad') ? 404 : 500).json({ error: error.message || 'Error al calcular sugerencia de divisiones' });
  }
});

// Crear fase (usuario autenticado)
/**
 * @swagger
 * /api/fases:
 *   post:
 *     summary: Crea una nueva fase
 *     tags: [Fases]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/Fase'
 *     responses:
 *       201:
 *         description: Fase creada
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 */
router.post(
  '/',
  verificarToken,
  cargarRolDesdeBD,
  // Antes esta ruta no validaba nada: cualquier usuario logueado podía crear una fase en la
  // temporada de cualquier competencia y quedaba en `administradores`, lo que después le
  // habilitaba editarla, borrarla, generarle fixture y finalizarla vía esAdminDeEntidad.
  requireCompetenciaPermission({
    permission: 'events.manage',
    resolveCompetenciaId: (req) => getCompetenciaIdFromTemporada(req.body?.temporada),
    missingMessage: 'Se requiere una temporada válida para crear la fase',
  }),
  async (req, res) => {
    try {
      const nuevaFase = new Fase({
        ...req.body,
        creadoPor: req.user.uid,
        administradores: [req.user.uid],
      });

      const guardada = await nuevaFase.save();
      res.status(201).json(guardada);
    } catch (error) {
      res.status(400).json({ error: error.message || 'Error al crear fase' });
    }
  }
);


// Actualizar fase (solo admins o creadores)
/**
 * @swagger
 * /api/fases/{id}:
 *   put:
 *     summary: Actualiza una fase
 *     tags: [Fases]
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
 *             $ref: '#/components/schemas/Fase'
 *     responses:
 *       200:
 *         description: Fase actualizada
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.put(
  '/:id',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  esAdminDeEntidad(Fase, 'fase'),
  async (req, res) => {
    try {
      Object.assign(req.fase, sinCamposProtegidos(req.body, ['temporada']));
      const actualizada = await req.fase.save();
      res.json(actualizada);
    } catch (error) {
      console.error('Error al actualizar fase:', error);
      res.status(400).json({ 
        error: 'Error al actualizar fase', 
        detalles: error.message,
        validacion: error.errors 
      });
    }
  }
);

// Eliminar fase (solo admins o creadores)
/**
 * @swagger
 * /api/fases/{id}:
 *   delete:
 *     summary: Elimina una fase
 *     tags: [Fases]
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
 *         description: Fase eliminada correctamente
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.delete(
  '/:id',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  esAdminDeEntidad(Fase, 'fase'),
  async (req, res) => {
    try {
      await req.fase.deleteOne();
      res.json({ mensaje: 'Fase eliminada correctamente' });
    } catch (error) {
      res.status(400).json({ error: 'Error al eliminar fase' });
    }
  }
);

// Finalizar fase y procesar progresiones
router.post(
  '/:id/finalizar',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  esAdminDeEntidad(Fase, 'fase'),
  async (req, res) => {
    try {
      const resultados = await StandingsService.processProgression(req.params.id);
      res.json({ 
        mensaje: 'Fase finalizada y equipos promovidos con éxito',
        detalles: resultados 
      });
    } catch (error) {
      console.error('Error al finalizar fase:', error);
      res.status(500).json({ error: 'Error al finalizar la fase', detalles: error.message });
    }
  }
);

export default router;
