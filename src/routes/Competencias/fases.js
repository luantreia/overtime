import { sinCamposProtegidos } from '../../utils/camposProtegidos.js';
import express from 'express';
import mongoose from 'mongoose';
import Fase from '../../models/Competencia/Fase.js';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { esAdminDeEntidad } from '../../middleware/esAdminDeEntidad.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import ParticipacionFase from '../../models/Equipo/ParticipacionFase.js';
import Partido from '../../models/Partido/Partido.js';
import { generarRoundRobinPorDivision } from '../../utils/fixtureGenerator.js';
import { crearFixtureUnaVez } from '../../services/fixtureService.js';
import { sortearFase } from '../../services/designacionArbitralService.js';
import { recordarClasificados } from '../../services/clasificacionService.js';
import { descoronarPorTabla } from '../../services/campeonService.js';
import { StandingsService } from '../../services/StandingsService.js';
import { recalcularFase } from '../../services/participacionFaseService.js';
import { requireCompetenciaPermission } from '../../middleware/requireCompetenciaPermission.js';
import { getCompetenciaIdFromTemporada } from '../../services/competenciaPermissionService.js';
import { borrarFase } from '../../services/proteccionCompetencias.js';
import { bajarEquipo, deshacerBaja, verBaja } from '../../services/bajaEnCursoService.js';
import { armarPromocion, confirmarMovimientos, guardarReglas, verMovimientos } from '../../services/movimientosService.js';
import { zonasDeTabla } from '../../utils/movimientosDivision.js';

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
router.post(
  '/:id/generar-fixture',
  validarObjectId,
  verificarToken,
  cargarRolDesdeBD,
  esAdminDeEntidad(Fase, 'fase'),
  async (req, res) => {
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

      const cantidad = await crearFixtureUnaVez({
        fase, competencia, temporadaId: fase.temporada._id, uid: req.user.uid, fecha: fase.temporada.fechaInicio || undefined,
      });

      // El fixture ya quedó: si el sorteo falla se puede repetir desde la fase.
      const arbitraje = fase.configuracion?.arbitraje?.sortearConFixture && fase.configuracion.arbitraje.equipos.length
        ? await sortearFase({ faseId, uid: req.user.uid }).catch((e) => { console.error('No se pudieron sortear los equipos árbitros:', e); return null; })
        : null;

      res.status(201).json({
        mensaje: 'Fixture generado con éxito',
        cantidad,
        arbitraje,
      });
    } catch (error) {
      if (error.status) {
        return res.status(error.status).json({ error: error.message, codigo: error.codigo, detalle: error.tipo });
      }
      console.error('Error generando fixture:', error);
      res.status(500).json({ error: 'Error al generar fixture' });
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

const cantidades = ({ descienden, ascienden, promocion }) => ({ descienden, ascienden, promocion });

/** Zonas por fila. Sin posiciones calculadas o sin partidos jugados, marcarlas sería inventar. */
function zonasDeLaTabla({ filas, reglas, fuera }) {
  const conDivision = filas.filter((f) => f.division);
  const empezo = conDivision.some((f) => f.partidosJugados > 0) && conDivision.every((f) => f.posicion !== null);
  if (!reglas || !empezo) return new Map();
  return zonasDeTabla({ filas: conDivision.map((f) => ({ equipo: f._id, division: f.division, posicion: f.posicion })), reglas, fuera });
}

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
    const fase = await Fase.findById(req.params.id).select('nombre tipo configuracion cambiosDeReglas cambioDivisiones').lean();
    if (!fase) return res.status(404).json({ error: 'Fase no encontrada' });

    const participaciones = await ParticipacionFase.find({ fase: req.params.id })
      .populate({
        path: 'participacionTemporada',
        select: 'equipo estado',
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
          seBajo: Boolean(p.baja),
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

    const reglas = fase.tipo === 'liga' ? fase.configuracion?.movimientos ?? null : null;
    // Con el cambio de divisiones ya confirmado, quien se baja después no corre las zonas.
    const fuera = new Set(participaciones
      .filter((p) => p.baja || (!fase.cambioDivisiones && p.participacionTemporada?.estado !== 'activo'))
      .map((p) => String(p._id)));
    const zonas = zonasDeLaTabla({ filas, reglas, fuera });
    const ultimoCambio = reglas ? fase.cambiosDeReglas?.at(-1) : null;

    return res.json({
      fase: { _id: String(fase._id), nombre: fase.nombre, tipo: fase.tipo },
      // null: torneo sin reglas de ascenso. `cambio`: la última vez que se tocaron con el torneo empezado.
      reglas: reglas && {
        ...cantidades(reglas),
        cambio: ultimoCambio ? { en: ultimoCambio.en, antes: ultimoCambio.antes ? cantidades(ultimoCambio.antes) : null } : null,
      },
      // Si nunca se recalculó, el orden que se devuelve es el de respaldo y conviene decirlo:
      // la UI puede avisar que la tabla es provisoria en vez de presentarla como oficial.
      calculada: filas.some((f) => f.posicion !== null),
      posiciones: filas.map((f) => ({ ...f, zona: zonas.get(f._id) ?? null })),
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

const responderReglas = (fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (error) {
    if (!error.status) console.error('Error en ascensos y descensos:', error);
    res.status(error.status ?? 500).json({
      error: error.status ? error.message : 'No se pudo completar. Probá de nuevo.', codigo: error.codigo, afectados: error.afectados,
    });
  }
};

/**
 * @swagger
 * /api/fases/{id}/movimientos:
 *   get:
 *     summary: Reglas de ascenso y descenso del torneo, y a dónde iría cada equipo con la tabla de ahora (público, no escribe)
 *     tags: [Fases]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: "{ reglas, tablaCerrada, partidosPendientes, resultado }. Sin reglas, resultado es null" }
 *       400: { description: La fase no es un torneo con tabla }
 *       404: { description: No existe }
 *   put:
 *     summary: Guarda las reglas. Lo que no se manda queda como estaba
 *     description: Con partidos jugados responde 409 CONFIRMAR con los equipos afectados; repetirlo con confirmar=true lo guarda y deja registro.
 *     tags: [Fases]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Guardado }
 *       400: { description: Regla inválida o no alcanzan los equipos }
 *       409: { description: El torneo ya empezó, falta confirmar }
 */
router.get('/:id/movimientos', validarObjectId, responderReglas((req) => verMovimientos(req.params.id, {
  bajas: typeof req.query.bajas === 'string' ? req.query.bajas.split(',').filter(Boolean) : [],
})));
router.put('/:id/movimientos', validarObjectId, verificarToken, cargarRolDesdeBD, esAdminDeEntidad(Fase, 'fase'),
  responderReglas((req) => guardarReglas({ faseId: req.params.id, body: req.body, uid: req.user.uid })));

/**
 * @swagger
 * /api/fases/{id}/movimientos/confirmar:
 *   post:
 *     summary: Confirma el cambio de divisiones. Arma el próximo torneo de la temporada o lo deja guardado para la edición siguiente
 *     description: "Body opcional { bajas: [equipo], ubicaciones: [{ equipo, division }] }. Se puede repetir mientras el próximo torneo no tenga partidos"
 *     tags: [Fases]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Confirmado }
 *       409: { description: "SIN_REGLAS, TABLA_ABIERTA, A_DEFINIR, EMPATE o YA_TIENE_PARTIDOS" }
 */
router.post('/:id/movimientos/confirmar', validarObjectId, verificarToken, cargarRolDesdeBD, esAdminDeEntidad(Fase, 'fase'),
  responderReglas((req) => confirmarMovimientos({ faseId: req.params.id, body: req.body, uid: req.user.uid })));

/**
 * @swagger
 * /api/fases/{id}/bajas/{equipo}:
 *   get:
 *     summary: "Qué pasaría si el equipo se baja con el torneo empezado: { regla, jugados, faltan, jugoLaMitad }"
 *     tags: [Fases]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *       - { in: path, name: equipo, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Resumen }
 *   post:
 *     summary: "Baja al equipo. Body opcional { regla } para aplicar otra que la del torneo"
 *     tags: [Fases]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *       - { in: path, name: equipo, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: "{ efecto: perdido | anulado, partidos }" }
 *       409: { description: "TABLA_CERRADA, YA_SE_BAJO o EN_JUEGO" }
 *   delete:
 *     summary: Deshace la baja mientras la tabla esté abierta
 *     tags: [Fases]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *       - { in: path, name: equipo, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Deshecha }
 *       409: { description: "TABLA_CERRADA o NO_SE_BAJO" }
 */
const conEquipo = (fn) => responderReglas((req) => {
  const { id, equipo } = req.params;
  if (!mongoose.isObjectIdOrHexString(equipo)) throw Object.assign(new Error('El equipo no es válido.'), { status: 400 });
  return fn({ faseId: id, equipoId: equipo, uid: req.user.uid, regla: req.body?.regla });
});
const soloAdmin = [validarObjectId, verificarToken, cargarRolDesdeBD, esAdminDeEntidad(Fase, 'fase')];
router.get('/:id/bajas/:equipo', soloAdmin, conEquipo(verBaja));
router.post('/:id/bajas/:equipo', soloAdmin, conEquipo(bajarEquipo));
router.delete('/:id/bajas/:equipo', soloAdmin, conEquipo(deshacerBaja));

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
        ...sinCamposProtegidos(req.body, ['pasaron', 'cambiosDeReglas', 'cambioDivisiones']),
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
      // `req.fase` trae sólo los campos del permiso.
      const antes = await Fase.findById(req.fase._id).select('estado tipo temporada configuracion.movimientos').lean();
      const cambios = sinCamposProtegidos(req.body, ['temporada', 'pasaron', 'cambiosDeReglas', 'cambioDivisiones']);
      // Las reglas de ascenso tienen su propia ruta, que avisa si el torneo ya empezó.
      for (const campo of Object.keys(cambios)) if (campo.startsWith('configuracion.')) delete cambios[campo];
      if (cambios.configuracion) cambios.configuracion = { ...cambios.configuracion, movimientos: antes.configuracion?.movimientos ?? null };
      Object.assign(req.fase, cambios);
      const actualizada = await req.fase.save();
      if (antes.estado === 'finalizada' && ['programada', 'en_curso'].includes(req.body?.estado)) {
        await descoronarPorTabla(antes);
        // La tabla puede cambiar: el cambio de divisiones se vuelve a confirmar.
        await Fase.updateOne({ _id: antes._id }, { $set: { cambioDivisiones: null } });
        await recordarClasificados(antes._id);
      }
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
      await borrarFase(req.fase._id);
      res.json({ mensaje: 'Fase eliminada correctamente' });
    } catch (error) {
      res.status(error.status ?? 400).json({ error: error.status ? error.message : 'Error al eliminar fase' });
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
      // Cerrarla antes de tiempo clasifica con la tabla por la mitad: hay que pedirlo a propósito.
      const pendientes = await Partido.countDocuments({ fase: req.params.id, estado: { $in: ['programado', 'en_juego'] } });
      if (pendientes && !req.body?.forzar) {
        return res.status(409).json({ error: pendientes === 1 ? 'Falta jugar 1 partido de esta fase' : `Faltan jugar ${pendientes} partidos de esta fase`, pendientes });
      }
      const resultados = await StandingsService.processProgression(req.params.id, req.user.uid);
      // La tabla ya quedó bien cerrada: un problema con la promoción no puede hacerlo fallar.
      resultados.promocion = await armarPromocion({ faseId: req.params.id, uid: req.user.uid }).catch((error) => {
        console.error('[promocion] no se pudo armar', req.params.id, error.message);
        return { partidos: 0, aviso: 'No pudimos armar los partidos de promoción. Cargalos desde esa fase.' };
      });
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
