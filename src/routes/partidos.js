import express from 'express';
import Partido from '../models/Partido/Partido.js';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../middleware/validacionObjectId.js';
import EquipoPartido from '../models/Equipo/EquipoPartido.js'; // asegurate de importar el modelo
import mongoose from 'mongoose';
import { getPaginationParams } from '../utils/pagination.js';
import { requireCompetenciaPermission } from '../middleware/requireCompetenciaPermission.js';
import { getCompetenciaIdFromFase, hasCompetenciaPermission } from '../services/competenciaPermissionService.js';
import { equiposConFormacionPropia, hasMatchPermission } from '../services/matchPermissionService.js';
import { partidosParaTrabajar } from '../services/partidosAsignadosService.js';
import { lugarDePartido } from '../services/sedesService.js';
import { permisosParaEditar } from '../utils/permisosEdicionPartido.js';
import { hasTeamPermission } from '../services/teamPermissionService.js';
import { obtenerJugadoresElegibles } from '../services/jugadoresElegiblesService.js';
import { requireTeamPermission } from '../middleware/requireTeamPermission.js';
import SetPartido from '../models/Partido/SetPartido.js';
import JugadorPartido from '../models/Jugador/JugadorPartido.js';
import EstadisticasJugadorSet from '../models/Jugador/EstadisticasJugadorSet.js';
import EstadisticasJugadorPartidoManual from '../models/Jugador/EstadisticasJugadorPartidoManual.js';
import Convocatoria from '../models/Equipo/Convocatoria.js';
import DesignacionArbitral from '../models/Partido/DesignacionArbitral.js';
import AsignacionPartido from '../models/Partido/AsignacionPartido.js';
import PlanillaEquipo from '../models/Equipo/PlanillaEquipo.js';
import SolicitudEdicion from '../models/SolicitudEdicion.js';
import { AuditoriaService } from '../services/auditoriaService.js';
import { resolverAlcanceEquipo } from '../services/alcanceEquipoAnaliticoService.js';
import { completarDuracionesEnSegundoPlano } from '../services/duracionesPartidoService.js';
import { fijarVideoPrincipal } from '../services/videoCatalogoService.js';
import { exigirConsentimiento } from '../services/altaGuiadaService.js';
import { cerrarVentanaEnVivo } from '../services/relojEnVivoService.js';
import { enumInvalido, valoresEnum } from '../validators/queryEnums.js';
import { validarTransicionPartido } from '../utils/transicionesPartido.js';
import { esPeriodoValido, rangoDePeriodo } from '../utils/periodoRanked.js';


const router = express.Router();

// Estas rutas son públicas: de la sede van sus datos, no quién la administra.
const SEDE_DE_PARTIDO = 'nombre direccion coordenadas canchas organizacion equipo';

/**
 * Poder editar un partido no alcanza para llevarlo a la competencia (o a una fase) de otro, ni para
 * cambiar por fuera del consenso el resultado de un partido de La Plaza que ya sumó al ranking.
 * Devuelve null si el cambio se puede hacer, o { status, body } con el motivo.
 */
async function bloqueoDeEdicion(partido, body, user) {
  const trae = (campo) => Object.prototype.hasOwnProperty.call(body, campo);
  const id = (v) => (v ? String(v._id || v) : null);
  const esAdmin = user.rol === 'admin';
  const aplicado = Boolean(partido.isRanked && partido.rankedMeta?.applied);

  const actual = id(partido.competencia);
  const competencia = trae('competencia') ? id(body.competencia) : actual;
  const cambiaCompetencia = competencia !== actual;
  const cambiaFase = trae('fase') && id(body.fase) !== id(partido.fase) && Boolean(id(body.fase));

  if (cambiaCompetencia && aplicado) {
    return {
      status: 409,
      body: { message: 'El partido ya sumó al ranking de su competencia. Revertí el resultado antes de cambiarla.', codigo: 'RANKED_APLICADO' },
    };
  }
  if (cambiaCompetencia && !competencia && partido.isRanked && !esAdmin) {
    return { status: 403, body: { message: 'Un partido ranked no puede quedar sin competencia' } };
  }

  const competenciaDeFase = cambiaFase ? await getCompetenciaIdFromFase(id(body.fase)) : null;
  if (competenciaDeFase && competencia && competenciaDeFase !== competencia) {
    return { status: 400, body: { message: 'La fase no pertenece a la competencia del partido' } };
  }
  const destinos = new Set([cambiaCompetencia && competencia, competenciaDeFase].filter((c) => c && c !== actual));
  for (const competenciaId of destinos) {
    const ok = await hasCompetenciaPermission({ competenciaId, usuarioId: user.uid, rolGlobal: user.rol, permission: 'events.manage' });
    if (!ok) return { status: 403, body: { message: 'No tenés permisos sobre la competencia de destino' } };
  }

  const tocaMarcador = ['marcadorLocal', 'marcadorVisitante', 'marcadorModificadoManualmente']
    .some((campo) => trae(campo) && body[campo] !== partido[campo]);
  if (tocaMarcador && aplicado && !actual && !esAdmin) return BLOQUEO_PLAZA;
  return null;
}

const BLOQUEO_PLAZA = {
  status: 409,
  body: { message: 'El resultado de un partido de La Plaza se cierra por consenso y no se puede editar', codigo: 'RESULTADO_CONSENSUADO' },
};

/**
 * @swagger
 * tags:
 *   name: Partidos
  *   description: Gestión de partidos
  */


// GET /api/partidos/admin - partidos que el usuario puede administrar
/**
 * @swagger
 * /api/partidos/admin:
 *   get:
 *     summary: Lista partidos administrables por el usuario
 *     tags: [Partidos]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lista de partidos
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       500:
 *         description: Error del servidor
 */
router.get('/admin', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    res.status(200).json(await partidosParaTrabajar({ uid: String(req.user.uid), rol: req.user.rol }));
  } catch (error) {
    console.error('Error al obtener partidos administrables:', error);
    res.status(500).json({ message: 'Error al obtener partidos administrables' });
  }
});

/**
 * GET /api/partidos/timeline?equipo=<id>[&desde=<ISO>&hasta=<ISO>]
 *
 * Los partidos de UN equipo, cada uno anotado con todo lo que hace falta para filtrarlo y
 * para saber qué datos tiene. Es la fuente de la línea temporal del panel de DT.
 *
 * Por qué un endpoint propio y no filtros sueltos sobre `GET /api/partidos`:
 *
 * 1. Los filtros que pide esa pantalla —modalidad, categoría, organización, rival, rango de
 *    fechas— se combinan entre sí y cada uno tiene que recalcular las opciones de los demás
 *    ("elegí Foam" tiene que descartar las competencias de Cloth). Resolverlo con un ida y
 *    vuelta al servidor por clic, sobre un backend con cold starts, es inusable. Se manda el
 *    conjunto entero del equipo una vez y el filtrado facetado ocurre en el navegador: un
 *    equipo juega decenas de partidos por temporada, no millones.
 * 2. Saber si un partido "tiene estadísticas" cruza cuatro colecciones y ninguna apunta al
 *    partido directamente (EstadisticasJugadorSet cuelga de SetPartido, la manual de
 *    JugadorPartido). Hacerlo desde el front es N+1; acá son seis consultas en total,
 *    agrupadas, sin importar cuántos partidos haya.
 *
 * Devuelve datos privados del equipo (la existencia y el estado de sus planillas), así que
 * pide `stats.view_private` sobre el equipo consultado.
 *
 * `?perspectiva=<equipoId>` arma la línea temporal a través de otro equipo (un rival, o uno de
 * los dos lados de un partido que `equipo` scouteó sin jugar) en vez de `equipo`. La respuesta
 * agrega `equiposDisponibles`: los equipos sobre los que `equipo` tiene algún dato propio, para
 * poblar el selector. Ver `resolverAlcanceEquipo` y `filasAnaliticasService.js`, que comparten
 * exactamente este mecanismo.
 */
router.get(
  '/timeline',
  verificarToken,
  cargarRolDesdeBD,
  requireTeamPermission({
    permission: 'stats.view_private',
    resolveEquipoId: (req) => req.query?.equipo,
    missingMessage: 'Se requiere el parámetro equipo',
  }),
  async (req, res) => {
    try {
      const equipoId = req.equipoIdPermisos;
      const { desde, hasta } = req.query;
      const perspectivaId = req.query.perspectiva || equipoId;

      const { partidoIds: idsEnAlcance, equiposDisponibles } = await resolverAlcanceEquipo(
        equipoId,
        { desde, hasta },
      );

      if (idsEnAlcance.length === 0) return res.json({ partidos: [], equiposDisponibles: [] });

      const partidosTodos = await Partido.find({ _id: { $in: idsEnAlcance } })
        .select(
          'fecha estado modalidad categoria ubicacion cancha jornada etapa nombrePartido ' +
            'marcadorLocal marcadorVisitante equipoLocal equipoVisitante competencia temporada fase'
        )
        .populate('equipoLocal', 'nombre escudo')
        .populate('equipoVisitante', 'nombre escudo')
        .populate({
          path: 'competencia',
          select: 'nombre modalidad categoria tipo organizacion',
          populate: { path: 'organizacion', select: 'nombre' },
        })
        .populate('temporada', 'nombre')
        .populate('fase', 'nombre')
        .sort({ fecha: -1 })
        .lean();

      // Sólo los partidos donde la perspectiva pedida jugó: un partido scouteado entre dos
      // terceros no dice nada sobre un cuarto equipo.
      const partidos = partidosTodos.filter((p) =>
        [p.equipoLocal?._id, p.equipoVisitante?._id].some(
          (id) => String(id) === String(perspectivaId),
        ),
      );

      if (partidos.length === 0) return res.json({ partidos: [], equiposDisponibles });

      const partidoIds = partidos.map((p) => p._id);

      // Las cuatro fuentes de "este partido tiene datos", todas en lote.
      const [sets, jugadorPartidos, planillas] = await Promise.all([
        SetPartido.find({ partido: { $in: partidoIds } }).select('_id partido').lean(),
        JugadorPartido.find({ partido: { $in: partidoIds }, equipo: perspectivaId })
          .select('_id partido')
          .lean(),
        // Siempre las planillas de `equipoId` (tus propias), nunca las del equipo consultado.
        PlanillaEquipo.find({ partido: { $in: partidoIds }, equipo: equipoId, tipoDuenio: 'equipo' })
          .select('_id partido estado modo fuentePreferida')
          .lean(),
      ]);

      const [statsSet, statsManual] = await Promise.all([
        EstadisticasJugadorSet.find({
          set: { $in: sets.map((s) => s._id) },
          equipo: perspectivaId,
        })
          .select('set estadoPublicacion')
          .lean(),
        EstadisticasJugadorPartidoManual.find({
          jugadorPartido: { $in: jugadorPartidos.map((jp) => jp._id) },
        })
          .select('jugadorPartido')
          .lean(),
      ]);

      const partidoDeSet = new Map(sets.map((s) => [String(s._id), String(s.partido)]));
      const partidoDeJp = new Map(jugadorPartidos.map((jp) => [String(jp._id), String(jp.partido)]));

      // 'organizacion' y 'publica' son los estados ya aprobados; 'privada',
      // 'pendiente_aprobacion' y 'rechazada' son estadísticas que existen pero que nadie
      // validó todavía. Esa es la diferencia entre "tiene datos" y "está verificado".
      const APROBADOS = new Set(['organizacion', 'publica']);

      const porPartido = new Map(
        partidoIds.map((id) => [
          String(id),
          { conSets: false, verificada: false, conManual: false },
        ])
      );

      for (const stat of statsSet) {
        const pid = partidoDeSet.get(String(stat.set));
        const acc = pid && porPartido.get(pid);
        if (!acc) continue;
        acc.conSets = true;
        if (APROBADOS.has(stat.estadoPublicacion)) acc.verificada = true;
      }

      for (const manual of statsManual) {
        const pid = partidoDeJp.get(String(manual.jugadorPartido));
        const acc = pid && porPartido.get(pid);
        if (acc) acc.conManual = true;
      }

      const planillaDePartido = new Map(planillas.map((pl) => [String(pl.partido), pl]));

      const resultado = partidos.map((partido) => {
        const pid = String(partido._id);
        const acc = porPartido.get(pid) ?? { conSets: false, verificada: false, conManual: false };
        const planilla = planillaDePartido.get(pid) ?? null;

        const esLocal = String(partido.equipoLocal?._id) === String(perspectivaId);
        const rival = esLocal ? partido.equipoVisitante : partido.equipoLocal;

        const tieneOficial = acc.conSets || acc.conManual;
        const tienePlanilla = Boolean(planilla);

        // `fuentePreferida` sólo desempata cuando existen las dos. Si hay una sola, esa se usa,
        // sin importar lo que diga la preferencia: preferir lo oficial no puede dejar sin datos
        // a un partido que sólo tiene planilla.
        let fuenteEfectiva = 'sin_datos';
        if (tieneOficial && tienePlanilla) {
          fuenteEfectiva = planilla.fuentePreferida === 'planilla' ? 'planilla' : 'oficial';
        } else if (tieneOficial) {
          fuenteEfectiva = 'oficial';
        } else if (tienePlanilla) {
          fuenteEfectiva = 'planilla';
        }

        return {
          _id: pid,
          fecha: partido.fecha,
          estado: partido.estado,
          // Del partido, NO de la competencia: son campos propios y obligatorios del partido, y
          // los amistosos no tienen competencia de la cual heredarlos.
          modalidad: partido.modalidad,
          categoria: partido.categoria,
          ubicacion: partido.ubicacion ?? null,
          jornada: partido.jornada ?? null,
          etapa: partido.etapa ?? null,
          nombrePartido: partido.nombrePartido ?? null,
          esLocal,
          marcadorEquipo: esLocal ? partido.marcadorLocal ?? 0 : partido.marcadorVisitante ?? 0,
          marcadorRival: esLocal ? partido.marcadorVisitante ?? 0 : partido.marcadorLocal ?? 0,
          rival: rival ? { _id: String(rival._id), nombre: rival.nombre, escudo: rival.escudo ?? null } : null,
          competencia: partido.competencia
            ? {
                _id: String(partido.competencia._id),
                nombre: partido.competencia.nombre,
                modalidad: partido.competencia.modalidad,
                categoria: partido.competencia.categoria,
                organizacion: partido.competencia.organizacion
                  ? {
                      _id: String(partido.competencia.organizacion._id),
                      nombre: partido.competencia.organizacion.nombre,
                    }
                  : null,
              }
            : null,
          temporada: partido.temporada
            ? { _id: String(partido.temporada._id), nombre: partido.temporada.nombre }
            : null,
          fase: partido.fase ? { _id: String(partido.fase._id), nombre: partido.fase.nombre } : null,
          datos: {
            oficial: {
              existe: tieneOficial,
              porSets: acc.conSets,
              directa: acc.conManual,
              verificada: acc.verificada,
            },
            planilla: planilla
              ? {
                  _id: String(planilla._id),
                  estado: planilla.estado,
                  modo: planilla.modo,
                  fuentePreferida: planilla.fuentePreferida ?? 'oficial',
                }
              : null,
            fuenteEfectiva,
          },
        };
      });

      return res.json({ partidos: resultado, equiposDisponibles });
    } catch (error) {
      console.error('Error armando la línea temporal de partidos:', error);
      return res.status(500).json({ message: 'Error al armar la línea temporal' });
    }
  }
);

// GET /api/partidos - Listar partidos, opcionalmente filtrados por fase o competencia
/**
 * @swagger
 * /api/partidos:
 *   get:
 *     summary: Lista partidos
 *     description: Permite filtrar por fase, competencia, tipo=amistoso y equipo.
 *     tags: [Partidos]
 *     parameters:
 *       - in: query
 *         name: fase
 *         schema:
 *           type: string
 *           format: ObjectId
 *       - in: query
 *         name: competencia
 *         schema:
 *           type: string
 *           format: ObjectId
 *       - in: query
 *         name: tipo
 *         schema:
 *           type: string
 *           enum: [amistoso, competencia]
 *       - in: query
 *         name: equipo
 *         schema:
 *           type: string
 *           format: ObjectId
 *       - in: query
 *         name: estado
 *         description: Acepta un valor único o múltiples (repitiendo el parámetro, ej. ?estado=programado&estado=en_juego)
 *         schema:
 *           oneOf:
 *             - type: string
 *             - type: array
 *               items:
 *                 type: string
 *       - in: query
 *         name: sede
 *         schema:
 *           type: string
 *           format: ObjectId
 *       - in: query
 *         name: conVideo
 *         description: Con "true", sólo partidos que tienen videoUrl cargado
 *         schema:
 *           type: string
 *           enum: ['true']
 *     responses:
 *       200:
 *         description: Lista de partidos
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Partido'
 *       500:
 *         description: Error del servidor
 */
router.get('/', async (req, res) => {
  try {
    const { fase, competencia, competenciaId, tipo, equipo, temporadaId, estado, jugador, sede, conVideo } = req.query;
    const filtro = {};
    const andConditions = [];

    const invalidoEstado = enumInvalido(estado, valoresEnum(Partido, 'estado'));
    if (invalidoEstado) {
      return res.status(400).json({
        error: 'Valor inválido para estado',
        codigo: 'QUERY_INVALIDA',
        detalle: { campo: 'estado', ...invalidoEstado },
      });
    }
    if (estado) {
      filtro.estado = Array.isArray(estado) ? { $in: estado } : estado;
    }

    const compId = competencia || competenciaId;
    const { page, limit, skip } = getPaginationParams(req);

    if (tipo === 'amistoso') {
      filtro.competencia = null;
    } else {
      if (fase) {
        if (mongoose.Types.ObjectId.isValid(fase)) {
          filtro.fase = fase;
        } else {
          return res.json({ items: [], total: 0, page, limit, pages: 0 });
        }
      } else if (esPeriodoValido(temporadaId)) {
        // Temporada del ranking: el cuarto en que se jugó.
        const { desde, hasta } = rangoDePeriodo(temporadaId);
        andConditions.push({ isRanked: true, fecha: { $gte: desde, $lt: hasta } });
      } else if (temporadaId) {
        if (mongoose.Types.ObjectId.isValid(temporadaId)) {
          const Fase = (await import('../models/Competencia/Fase.js')).default;
          const fases = await Fase.find({ temporada: temporadaId }).select('_id');
          const faseIds = fases.map(f => f._id);
          andConditions.push({
            $or: [
              { fase: { $in: faseIds } },
              { 'rankedMeta.temporadaId': temporadaId }
            ]
          });
        }
      }

      if (compId) {
        const compIds = Array.isArray(compId) ? compId : [compId];
        if (compIds.every((id) => mongoose.Types.ObjectId.isValid(id))) {
          filtro.competencia = compIds.length > 1 ? { $in: compIds } : compIds[0];
        } else {
          return res.json({ items: [], total: 0, page, limit, pages: 0 });
        }
      } else if (tipo === 'competencia') {
        filtro.competencia = { $ne: null };
      }
    }

    if (equipo) {
      if (mongoose.Types.ObjectId.isValid(equipo)) {
        andConditions.push({
          $or: [
            { equipoLocal: equipo },
            { equipoVisitante: equipo }
          ]
        });
      } else {
        return res.json({ items: [], total: 0, page, limit, pages: 0 });
      }
    }

    if (jugador) {
      if (mongoose.Types.ObjectId.isValid(jugador)) {
        const JugadorPartido = (await import('../models/Jugador/JugadorPartido.js')).default;
        const jps = await JugadorPartido.find({ jugador }).select('partido').lean();
        const partidoIds = jps.map(jp => jp.partido);
        andConditions.push({ _id: { $in: partidoIds } });
      } else {
        return res.json({ items: [], total: 0, page, limit, pages: 0 });
      }
    }

    if (sede) {
      if (mongoose.Types.ObjectId.isValid(sede)) {
        filtro.sede = sede;
      } else {
        return res.json({ items: [], total: 0, page, limit, pages: 0 });
      }
    }

    // Overtime TV (Public /tv) sólo necesita los partidos con link de video: son unas decenas
    // entre miles, así que filtrar acá evita bajar el listado entero para descartarlo.
    if (conVideo === 'true') {
      filtro.videoUrl = { $nin: ['', null] };
    }

    // Public /partidos por defecto: sólo lo que se puede creer. Fuera quedan los programados
    // con fecha pasada (no se jugaron o no se cargaron), los en_juego que nadie cerró, los
    // finalizados 0-0 sin ningún set, y suspendidos/cancelados.
    if (req.query.confiables === 'true') {
      const ahora = Date.now();
      const conSetsCerrados = await SetPartido.distinct('partido', { estadoSet: 'finalizado' });
      andConditions.push({
        $or: [
          {
            estado: 'finalizado',
            $or: [
              { marcadorLocal: { $gt: 0 } },
              { marcadorVisitante: { $gt: 0 } },
              { _id: { $in: conSetsCerrados } },
            ],
          },
          { estado: 'en_juego', updatedAt: { $gte: new Date(ahora - 24 * 3600e3) } },
          { estado: 'programado', fecha: { $gte: new Date(ahora - 6 * 3600e3) } },
        ],
      });
    }

    // Fecha a confirmar (fixture cargado sin día definido): `excluir` los saca, `solo` deja
    // únicamente esos. confiables=true implica `excluir` salvo que se pida otra cosa. El regex
    // sobre la jornada cubre los cargados antes de fechaConfirmada (scripts/marcarFechasAConfirmar.js).
    const modoAConfirmar = req.query.fechaAConfirmar || (req.query.confiables === 'true' ? 'excluir' : null);
    const esAConfirmar = { $or: [{ fechaConfirmada: false }, { jornada: /a confirmar/i }] };
    if (modoAConfirmar === 'solo') {
      andConditions.push(esAConfirmar);
    } else if (modoAConfirmar === 'excluir') {
      andConditions.push({ $nor: [esAConfirmar] });
    }

    if (andConditions.length > 0) {
      filtro.$and = andConditions;
    }

    const [total, partidos] = await Promise.all([
      Partido.countDocuments(filtro),
      Partido.find(filtro)
        .populate([
          'competencia',
          'temporada',
          'fase',
          'equipoLocal',
          'equipoVisitante',
          'participacionFaseLocal',
          'participacionFaseVisitante',
          'matchTeams',
          { path: 'sede', select: SEDE_DE_PARTIDO },
          // Sólo el nombre. Esta ruta es publica (no lleva verificarToken) y popular el Usuario
          // entero devolvia el email de cada DT y admin que creo o administra un partido: con un
          // solo GET se enumeraban los mails de todos los entrenadores de la plataforma. El
          // passwordHash ya estaba a salvo por el select:false del modelo, el email no.
          { path: 'creadoPor', select: 'nombre' },
          { path: 'administradores', select: 'nombre' }
        ])
        .populate('sets', '_id numeroSet estadoSet ganadorSet duracionReal')
        // Descendente: con más de `limit` partidos totales (tope 1000, ver getPaginationParams),
        // una consulta sin filtro angosto se corta — mejor perder los más viejos que los recientes.
        .sort({ fecha: -1 })
        .skip(skip)
        .limit(limit)
    ]);

    res.json({
      items: partidos,
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit))
    });
  } catch (err) {
    res.status(500).json({ message: 'Error al obtener partidos', error: err.message });
  }
});

// GET /api/partidos/:id - Obtener partido por ID
/**
 * @swagger
 * /api/partidos/{id}:
 *   get:
 *     summary: Obtiene un partido por ID
 *     tags: [Partidos]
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
 *         description: Partido obtenido
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Partido'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
/**
 * @swagger
 * /api/partidos/destacados:
 *   get:
 *     summary: Partidos finalizados ordenados por cuánta información real tienen
 *     description: >
 *       Para la home pública. "Próximo" o "en vivo" no son señales confiables (fixtures con
 *       fechas de relleno, partidos que nadie cerró), así que se recomiendan partidos ya
 *       jugados según sus datos: sets, estadísticas publicadas, video, instancia y antigüedad.
 *       Un finalizado 0-0 sin sets se descarta: es un resultado que nadie cargó.
 *     tags: [Partidos]
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 6, maximum: 30 }
 *     responses:
 *       200: { description: Lista de partidos con `destacado.puntaje` y `destacado.senales` }
 */
const PESO_ETAPA = { final: 4, semifinal: 3, tercer_puesto: 2, cuartos: 2, octavos: 1 };
const DIA_MS = 24 * 3600e3;

router.get('/destacados', async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 6, 1), 30);

    const candidatos = await Partido.find({
      estado: 'finalizado',
      fecha: { $gte: new Date(Date.now() - 365 * DIA_MS), $lte: new Date() },
      // Los rankeados de LoD se juegan con equipos de color armados en el momento ("Ranked Rojo"
      // vs "Ranked Azul"): son partidos reales, pero no le dicen nada a un hincha.
      'rankedMeta.teamColors': { $exists: false },
    })
      .select('fecha estado modalidad categoria etapa nombrePartido marcadorLocal marcadorVisitante equipoLocal equipoVisitante competencia videoUrl videos')
      .populate('equipoLocal', 'nombre escudo')
      .populate('equipoVisitante', 'nombre escudo')
      .populate('competencia', 'nombre')
      .sort({ fecha: -1 })
      .limit(400)
      .lean();
    if (candidatos.length === 0) return res.json([]);

    const ids = candidatos.map((p) => p._id);
    const sets = await SetPartido.find({ partido: { $in: ids } })
      .select('partido numeroSet ganadorSet estadoSet')
      .lean();
    // Sólo estadísticas aprobadas ('organizacion' o 'publica', mismo criterio que /timeline):
    // las privadas o pendientes de aprobación no cuentan como dato real.
    const setsConStats = await EstadisticasJugadorSet.distinct('set', {
      set: { $in: sets.map((s) => s._id) },
      estadoPublicacion: { $in: ['organizacion', 'publica'] },
    });
    const conStats = new Set(setsConStats.map(String));

    const setsPorPartido = new Map();
    for (const s of sets) {
      const k = String(s.partido);
      if (!setsPorPartido.has(k)) setsPorPartido.set(k, []);
      setsPorPartido.get(k).push(s);
    }

    const puntuados = [];
    for (const p of candidatos) {
      const ss = (setsPorPartido.get(String(p._id)) || []).sort((a, b) => a.numeroSet - b.numeroSet);
      const setsCerrados = ss.filter((s) => s.estadoSet === 'finalizado').length;
      const conMarcador = (p.marcadorLocal || 0) + (p.marcadorVisitante || 0) > 0;
      if (!conMarcador && setsCerrados === 0) continue;

      const senales = {
        marcador: conMarcador,
        sets: setsCerrados,
        estadisticas: ss.some((s) => conStats.has(String(s._id))),
        video: Boolean(p.videoUrl) || (p.videos?.length ?? 0) > 0,
        etapa: p.etapa && p.etapa !== 'otro' ? p.etapa : null,
      };
      const dias = (Date.now() - new Date(p.fecha).getTime()) / DIA_MS;
      const puntaje =
        (senales.marcador ? 1 : 0) +
        (senales.sets ? 2 + Math.min(senales.sets, 10) * 0.1 : 0) +
        (senales.estadisticas ? 3 : 0) +
        (senales.video ? 3 : 0) +
        (PESO_ETAPA[senales.etapa] || 0) +
        // Reciente pesa, pero no tapa a un partido con muchos más datos.
        Math.max(0, 2 - dias / 45);

      const { videoUrl, videos, ...resto } = p;
      puntuados.push({
        ...resto,
        id: String(p._id),
        sets: ss.map(({ numeroSet, ganadorSet, estadoSet }) => ({ numeroSet, ganadorSet, estadoSet })),
        destacado: { puntaje: Math.round(puntaje * 10) / 10, senales },
      });
    }

    puntuados.sort((a, b) => b.destacado.puntaje - a.destacado.puntaje);
    res.json(puntuados.slice(0, limit));
  } catch (error) {
    console.error('Error en /partidos/destacados:', error);
    res.status(500).json({ message: 'Error al obtener partidos destacados' });
  }
});

router.get('/:id', validarObjectId, async (req, res) => {
  try {
    const partido = await Partido.findById(req.params.id)
      .populate([
        'competencia',
        'temporada',
        'fase',
        'equipoLocal',
        'equipoVisitante',
        'participacionFaseLocal',
        'participacionFaseVisitante',
        { path: 'sede', select: SEDE_DE_PARTIDO },
        // Idem GET /api/partidos: esta ruta tampoco exige token, asi que nada de emails.
        { path: 'creadoPor', select: 'nombre' },
        { path: 'administradores', select: 'nombre' }
      ]);

    if (!partido) return res.status(404).json({ message: 'Partido no encontrado' });
    res.json(partido);
  } catch (err) {
    res.status(500).json({ message: 'Error al obtener el partido', error: err.message });
  }
});

// POST /api/partidos
/**
 * @swagger
 * /api/partidos:
 *   post:
 *     summary: Crea un nuevo partido
 *     tags: [Partidos]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/Partido'
 *     responses:
 *       201:
 *         description: Partido creado
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       500:
 *         description: Error del servidor
 */
router.post(
  '/',
  verificarToken,
  cargarRolDesdeBD,
  // Antes esta ruta no validaba nada: cualquier usuario logueado podía crear partidos dentro de
  // la fase/competencia de otro. Los amistosos sueltos (sin fase ni competencia) siguen abiertos
  // a propósito — los crean DTs y jugadores con `crearAmistoso` desde dodgeballmanager y Manager.
  requireCompetenciaPermission({
    permission: 'events.manage',
    allowWhenUnresolved: true,
    resolveCompetenciaId: async (req) => {
      if (req.body?.competencia) return String(req.body.competencia);
      if (req.body?.fase) return getCompetenciaIdFromFase(req.body.fase);
      return null; // amistoso: no cuelga de ninguna competencia
    },
  }),
  async (req, res) => {
  try {
    // El permiso se validó contra `competencia`: la fase no puede ser de otra.
    if (req.body.competencia && req.body.fase) {
      const competenciaDeFase = await getCompetenciaIdFromFase(req.body.fase);
      if (competenciaDeFase && competenciaDeFase !== String(req.body.competencia)) {
        return res.status(400).json({ message: 'La fase no pertenece a la competencia indicada' });
      }
    }
    const { participacionFaseLocal, participacionFaseVisitante } = req.body;
    const data = {
      ...req.body,
      ...(await lugarDePartido(req.body)),
      creadoPor: req.user.uid,
    };
    // Los enlaces de una llave los arma sólo el generador de fixture.
    for (const campo of ['llave', 'ronda', 'condicional', 'avanzaGanadorA', 'avanzaPerdedorA']) delete data[campo];
    // Un amistoso (sin competencia) no pasó por ningún chequeo de permisos más que estar
    // logueado: no puede nacer ya finalizado ni con resultado o rating cargado. El resultado se
    // carga después por PUT, que exige match.resultado. Los de competencia ya exigieron permiso
    // sobre la competencia (ver requireCompetenciaPermission arriba), y el admin global pasa.
    if (!req.competenciaIdPermisos && req.user?.rol !== 'admin') {
      for (const campo of ['estado', 'marcadorLocal', 'marcadorVisitante', 'marcadorModificadoManualmente',
        'resultado', 'isRanked', 'rankedMeta', 'ratingDeltas', 'administradores']) {
        delete data[campo];
      }
    }
    const ParticipacionFase = (await import('../models/Equipo/ParticipacionFase.js')).default;
    const Fase = (await import('../models/Competencia/Fase.js')).default;
    const Competencia = (await import('../models/Competencia/Competencia.js')).default;


    // Resolver equipoLocal y equipoVisitante si no vienen
    if (participacionFaseLocal) {
      const pfLocal = await ParticipacionFase.findById(participacionFaseLocal).populate({
        path: 'participacionTemporada',
        populate: 'equipo',
      });
      data.equipoLocal = pfLocal?.participacionTemporada?.equipo?._id;
    }

    if (participacionFaseVisitante) {
      const pfVisitante = await ParticipacionFase.findById(participacionFaseVisitante).populate({
        path: 'participacionTemporada',
        populate: 'equipo',
      });
      data.equipoVisitante = pfVisitante?.participacionTemporada?.equipo?._id;
    }

  // --- Completar competencia y temporada desde fase ---
  if ((!data.competencia || !data.temporada) && data.fase) {
    const fase = await Fase.findById(data.fase)
      .populate({
        path: 'temporada',
        populate: { path: 'competencia' }
      });

    if (fase?.temporada?.competencia?._id && !data.competencia) {
      data.competencia = fase.temporada.competencia._id;
    }
    if (fase?.temporada?._id && !data.temporada) {
      data.temporada = fase.temporada._id;
    }
  }

  // --- Completar modalidad y categoría desde competencia ---
  if (data.competencia && (!data.modalidad || !data.categoria)) {
    const comp = await Competencia.findById(data.competencia);
    if (comp) {
      if (!data.modalidad) data.modalidad = comp.modalidad;
      if (!data.categoria) data.categoria = comp.categoria;
    }
  }

    await exigirConsentimiento({
      competenciaId: data.competencia, equipos: [data.equipoLocal, data.equipoVisitante], uid: req.user.uid, rol: req.user.rol, paraJugar: true,
    });

  console.log('Datos para crear partido:', data);
    const nuevoPartido = new Partido(data);
    await nuevoPartido.save();


    // Crear equipo local
    await EquipoPartido.create({
      partido: nuevoPartido._id,
      equipo: nuevoPartido.equipoLocal,
      participacionFase: nuevoPartido.participacionFaseLocal,
      esLocal: true,
      creadoPor: req.user.uid,  
    });

    // Crear equipo visitante
    await EquipoPartido.create({
      partido: nuevoPartido._id,
      equipo: nuevoPartido.equipoVisitante,
      participacionFase: nuevoPartido.participacionFaseVisitante,
      esLocal: false,
      creadoPor: req.user.uid,
    });

    // Después de crear EquipoPartido local y visitante
    if (nuevoPartido.estado === 'finalizado') {
      await nuevoPartido.recalcularMarcador(); // Opcional, si querés calcular por sets
      await nuevoPartido.save(); // Esto dispara el post('save') y asigna resultado a los equipos
    }

    res.status(201).json(nuevoPartido);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ message: err.message });
    console.error('Error creando partido:', err);
    res.status(400).json({ message: 'Error al crear el partido', error: err.message });
  }
  }
);

// PUT /api/partidos/:id - Actualizar partido
/**
 * @swagger
 * /api/partidos/{id}:
 *   put:
 *     summary: Actualiza un partido
 *     tags: [Partidos]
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
 *             $ref: '#/components/schemas/Partido'
 *     responses:
 *       200:
 *         description: Partido actualizado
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
router.put(
  '/:id',
  verificarToken,
  cargarRolDesdeBD,
  validarObjectId,
  async (req, res) => {
    try {
      const partido = await Partido.findById(req.params.id);
      if (!partido) {
        return res.status(404).json({ message: 'Partido no encontrado' });
      }

      // hasMatchPermission ya contempla admin global, creador y administradores del partido —
      // o sea todo lo que validaba el chequeo inline anterior — y además habilita a quien
      // gestiona la competencia y a los planilleros/árbitros con asignación vigente.
      // Cada campo pide lo suyo: un planillero carga el resultado, pero no mueve la fecha.
      for (const permission of permisosParaEditar(req.body)) {
        const puede = await hasMatchPermission({
          partidoId: req.params.id, usuarioId: req.user.uid, rolGlobal: req.user.rol, permission,
        });
        if (!puede) {
          return res.status(403).json({ message: ['match.gestion', 'match.agenda'].includes(permission)
            ? 'Esos datos del partido los cambia quien organiza la competencia'
            : 'No tiene permiso para editar este partido' });
        }
      }

      const camposEditables = [
        'fecha',
        'fechaConfirmada',
        'ubicacion',
        'estado',
        'fase',
        'etapa',
        'jornada',
        'participacionFaseLocal',
        'participacionFaseVisitante',
        'marcadorModificadoManualmente',
        'marcadorLocal',
        'marcadorVisitante',
        'modoEstadisticas',
        'modoVisualizacion',
        'grupo',
        'division',
        'nombrePartido',
        'posicionBracket',
        // videoUrl NO va acá: es proyección del catálogo de videos (ver abajo).
        // Nuevos campos permitidos a editar
        'modalidad',
        'categoria',
        'competencia',
        // Timer fields
        'timerMatchValue',
        'timerMatchRunning',
        'timerMatchLastUpdate',
        'period'
      ];

      const objectIdCampos = ['fase', 'participacionFaseLocal', 'participacionFaseVisitante', 'competencia'];

      if (Object.prototype.hasOwnProperty.call(req.body, 'estado')) {
        const violacion = validarTransicionPartido(partido.estado, req.body.estado);
        if (violacion) {
          return res.status(409).json({
            error: `Transición de estado no permitida: ${violacion.desde} → ${violacion.hacia}`,
            codigo: 'TRANSICION_INVALIDA',
            detalle: violacion,
          });
        }
      }

      const bloqueo = await bloqueoDeEdicion(partido, req.body, req.user);
      if (bloqueo) return res.status(bloqueo.status).json(bloqueo.body);
      const lugar = await lugarDePartido(req.body, partido);

      for (const campo of camposEditables) {
        if (Object.prototype.hasOwnProperty.call(req.body, campo)) {
          if (objectIdCampos.includes(campo)) {
            if (req.body[campo] && !mongoose.Types.ObjectId.isValid(req.body[campo])) {
              return res.status(400).json({ message: `ID inválido para campo ${campo}` });
            }
            partido[campo] = req.body[campo] || null;
          } else {
            partido[campo] = req.body[campo];
          }
        }
      }

      partido.set(lugar);
      if (partido.isModified('competencia')) {
        await exigirConsentimiento({
          competenciaId: partido.competencia, equipos: [partido.equipoLocal, partido.equipoVisitante], uid: req.user.uid, rol: req.user.rol, paraJugar: true,
        });
      }

      await partido.save();
      // El link de video va al catálogo (models/Video/Video.js), que rearma videoUrl / videos.
      if (req.body.videoUrl !== undefined) {
        try {
          const proy = await fijarVideoPrincipal(partido._id, req.body.videoUrl, { creadoPor: req.user?.uid });
          partido.set(proy);
        } catch (e) {
          return res.status(e.status || 500).json({ message: e.message });
        }
      }
      const { avisoLlave } = partido.$locals;
      res.json(avisoLlave ? { ...partido.toJSON(), avisoLlave } : partido);
      // Finalizado con la consola: cierra el inicio/fin del partido en vivo.
      if (req.body.estado === 'finalizado') {
        cerrarVentanaEnVivo(partido._id).catch((e) => console.error('[ventana] no se pudo cerrar', e.message));
      }
      // Un video nuevo o cambiado: su duración se guarda para Overtime TV (sin demorar la respuesta).
      if (req.body.videoUrl !== undefined && partido.videoUrl) completarDuracionesEnSegundoPlano(partido._id);
    } catch (err) {
      if (err.status) return res.status(err.status).json({ message: err.message });
      console.error('[ERROR][PUT /partidos/:id]', err);
      res.status(500).json({ message: 'Error interno al actualizar el partido', error: err.message });
    }
  }
);

// PUT /api/partidos/:id/recalcular-marcador - Recalcular marcador desde sets
/**
 * @swagger
 * /api/partidos/{id}/recalcular-marcador:
 *   put:
 *     summary: Recalcula el marcador del partido desde sus sets
 *     tags: [Partidos]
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
 *         description: Marcador recalculado
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
router.put(
  '/:id/recalcular-marcador',
  verificarToken,
  cargarRolDesdeBD,
  validarObjectId,
  async (req, res) => {
    try {
      const partido = await Partido.findById(req.params.id);
      if (!partido) {
        return res.status(404).json({ message: 'Partido no encontrado' });
      }

      const puede = await hasMatchPermission({
        partidoId: req.params.id,
        usuarioId: req.user.uid,
        rolGlobal: req.user.rol,
        permission: 'match.resultado',
      });

      if (!puede) {
        return res.status(403).json({ message: 'No tiene permiso para recalcular el marcador de este partido' });
      }

      if (partido.isRanked && partido.rankedMeta?.applied && !partido.competencia && req.user.rol !== 'admin') {
        return res.status(BLOQUEO_PLAZA.status).json(BLOQUEO_PLAZA.body);
      }

      // Recalcular marcador desde sets
      await partido.recalcularMarcador();
      partido.marcadorModificadoManualmente = false;
      await partido.save();

      res.json(partido);
    } catch (err) {
      console.error('[ERROR][PUT /partidos/:id/recalcular-marcador]', err);
      res.status(500).json({ message: 'Error interno al recalcular marcador', error: err.message });
    }
  }
);

// DELETE /api/partidos/:id - Eliminar partido
/**
 * @swagger
 * /api/partidos/{id}:
 *   delete:
 *     summary: Elimina un partido
 *     tags: [Partidos]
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
 *         description: Partido eliminado correctamente
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error del servidor
 */
router.delete('/:id', verificarToken, cargarRolDesdeBD, validarObjectId, async (req, res) => {
  try {
    const partido = await Partido.findById(req.params.id);
    if (!partido) return res.status(404).json({ message: 'Partido no encontrado' });

    if (
      partido.creadoPor !== req.user.uid &&
      !partido.administradores.includes(req.user.uid) &&
      req.user.rol !== 'admin'
    ) {
      return res.status(403).json({ message: 'No tiene permiso para eliminar este partido' });
    }

    // Sacar primero lo que sumó al ranking. Si falla, no se borra: las filas que permiten restarlo
    // se irían con el partido y el rating quedaría mal para siempre. Repetir el borrado lo completa.
    if (partido.isRanked) {
      const { revertRankedResult } = await import('../services/ratingService.js');
      await revertRankedResult(partido._id.toString());
    }

    // Las PlanillaEquipo de este partido (y lo que cuelga de ellas) nunca se cascadean
    // acá a propósito: son el análisis privado de un equipo y tienen que sobrevivir al
    // borrado del partido oficial para poder reasignarse a otro partido después (ver
    // PUT /planillas-equipo/:id/partido). Si alguna estaba esperando oficialización, esa
    // solicitud ya no tiene con qué materializarse — se cancela y la planilla vuelve a
    // borrador para que su dueño la pueda reasignar en vez de quedar huérfana y bloqueada.
    try {
      const planillasAfectadas = await PlanillaEquipo.find({ partido: req.params.id })
        .select('_id estado solicitudOficializacion')
        .lean();

      const pendientes = planillasAfectadas.filter(
        (p) => p.estado === 'pendiente_oficializacion' && p.solicitudOficializacion,
      );

      if (pendientes.length) {
        await Promise.all([
          SolicitudEdicion.updateMany(
            { _id: { $in: pendientes.map((p) => p.solicitudOficializacion) }, estado: 'pendiente' },
            {
              $set: {
                estado: 'cancelado',
                motivoRechazo: 'El partido fue eliminado antes de resolverse la solicitud',
              },
            },
          ),
          PlanillaEquipo.updateMany(
            { _id: { $in: pendientes.map((p) => p._id) } },
            { $set: { estado: 'borrador' }, $unset: { solicitudOficializacion: 1 } },
          ),
        ]);
      }
    } catch (planillaErr) {
      console.warn('Error liberando planillas del partido eliminado:', planillaErr.message);
    }

    await partido.deleteOne();
    await Convocatoria.deleteMany({ partido: req.params.id });
    await DesignacionArbitral.deleteMany({ partido: req.params.id });
    await AsignacionPartido.deleteMany({ partido: req.params.id });

    // Registrar auditoría. A diferencia del resto de las rutas de este archivo (que no
    // la tienen), el borrado es irreversible y hoy no pasa por SolicitudEdicion, así que
    // esta es la única traza de quién lo hizo.
    try {
      await AuditoriaService.registrar(
        req.user.uid,
        'Partido',
        req.params.id,
        'DELETE',
        { before: partido.toObject(), after: null },
        req,
      );
    } catch (auditErr) {
      console.warn('Error registrando auditoría de borrado de partido:', auditErr.message);
    }

    // Limpieza de colecciones relacionadas
    try {
      const MatchPlayer = mongoose.model('MatchPlayer');
      const MatchTeam = mongoose.model('MatchTeam');
      const EquipoPartido = mongoose.model('EquipoPartido');
      const SetPartido = mongoose.model('SetPartido');
      const Lobby = mongoose.model('Lobby');

      await Promise.all([
        MatchPlayer.deleteMany({ partidoId: req.params.id }),
        MatchTeam.deleteMany({ partidoId: req.params.id }),
        EquipoPartido.deleteMany({ partido: req.params.id }),
        SetPartido.deleteMany({ partido: req.params.id }),
        // Si venía de un Lobby de La Plaza, marcarlo como cancelado/revertido
        Lobby.updateOne({ matchId: req.params.id }, { $set: { status: 'cancelled' }, $unset: { matchId: 1 } })
      ]);
    } catch (cleanErr) {
      console.warn('Error en limpieza de tablas relacionadas:', cleanErr.message);
    }

    res.json({ message: 'Partido eliminado correctamente' });
  } catch (err) {
    res.status(500).json({ message: 'Error al eliminar el partido', error: err.message });
  }
});

/**
 * @swagger
 * /api/partidos/{id}/jugadores-elegibles:
 *   get:
 *     summary: Jugadores que pueden aparecer en la captura de este partido
 *     tags: [Partidos]
 *     description: >
 *       Resuelve la lista por cascada — convocatoria del partido, si no lista de buena
 *       fe de la temporada, si no plantel vigente A LA FECHA DEL PARTIDO — y le aplica
 *       la categoría de la competencia. Existe para que la captura deje de ofrecer
 *       jugadores con contratos de años anteriores. El campo `origen` dice de dónde
 *       salió la lista, y `excluidos` cuántos quedaron afuera y por qué.
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: ObjectId }
 *       - in: query
 *         name: equipo
 *         required: true
 *         schema: { type: string, format: ObjectId }
 *     responses:
 *       200: { description: Lista de elegibles con su origen }
 *       400: { description: Falta el equipo o es inválido }
 *       403: { description: El equipo no juega este partido }
 *       404: { description: Partido no encontrado }
 */
router.get('/:id/jugadores-elegibles', validarObjectId, verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const { equipo } = req.query;
    if (!equipo || !mongoose.Types.ObjectId.isValid(equipo)) {
      return res.status(400).json({ message: 'Se requiere un equipo válido' });
    }

    const resultado = await obtenerJugadoresElegibles({ partidoId: req.params.id, equipoId: equipo });

    if (!resultado) return res.status(404).json({ message: 'Partido no encontrado' });
    if (resultado.noParticipa) {
      return res.status(403).json({ message: 'El equipo no participa de este partido' });
    }

    return res.status(200).json(resultado);
  } catch (error) {
    console.error('Error resolviendo jugadores elegibles:', error);
    return res.status(500).json({ message: 'Error al resolver los jugadores elegibles' });
  }
});

/**
 * @swagger
 * /api/partidos/{id}/mis-permisos:
 *   get:
 *     summary: Qué puede hacer el usuario autenticado sobre este partido
 *     tags: [Partidos]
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
 *         description: Permisos del usuario sobre el partido
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 partidoId: { type: string }
 *                 esCompetencia: { type: boolean }
 *                 canManageLineup: { type: boolean }
 *                 canManageSets: { type: boolean }
 *                 canSetResultado: { type: boolean }
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 */
// Espejo de /equipos/:id/mis-permisos, pero para la capa de partido. La UI lo
// necesita para no ofrecer acciones que el backend va a rechazar: en un partido
// de competencia, cargar alineación o sets es del organizador o de quien tenga
// una asignación vigente, no de los equipos que juegan.
router.get('/:id/mis-permisos', validarObjectId, verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const partidoId = req.params.id;
    const usuarioId = req.user.uid;
    const rolGlobal = req.user.rol;

    const partido = await Partido.findById(partidoId)
      .select('competencia equipoLocal equipoVisitante')
      .lean();
    if (!partido) {
      return res.status(404).json({ message: 'Partido no encontrado' });
    }

    // `stats.capture` se valida por equipo, no por partido: un DT puede cargar las estadísticas
    // de su plantel y no las del rival. El panel mostraba las dos grillas por igual, así que se
    // cargaban los números del rival, se guardaban los propios y los ajenos morían en un 403
    // con un error genérico. Devolvemos el permiso por lado para que la UI sólo ofrezca lo que
    // el usuario puede escribir de verdad.
    const puedeCapturarEquipo = (equipoId) =>
      equipoId
        ? hasTeamPermission({ equipoId: String(equipoId), usuarioId, rolGlobal, permission: 'stats.capture' })
        : Promise.resolve(false);

    const [canManageLineup, canManageSets, canSetResultado, canManageVideo, canBroadcast, canManage, canCaptureLocal, canCaptureVisitante, equiposFormacion] =
      await Promise.all([
        hasMatchPermission({ partidoId, usuarioId, rolGlobal, permission: 'match.lineup' }),
        hasMatchPermission({ partidoId, usuarioId, rolGlobal, permission: 'match.sets' }),
        hasMatchPermission({ partidoId, usuarioId, rolGlobal, permission: 'match.resultado' }),
        hasMatchPermission({ partidoId, usuarioId, rolGlobal, permission: 'match.video' }),
        hasMatchPermission({ partidoId, usuarioId, rolGlobal, permission: 'match.broadcast' }),
        hasMatchPermission({ partidoId, usuarioId, rolGlobal, permission: 'match.gestion' }),
        puedeCapturarEquipo(partido.equipoLocal),
        puedeCapturarEquipo(partido.equipoVisitante),
        equiposConFormacionPropia({ partidoId, usuarioId, rolGlobal }),
      ]);

    return res.status(200).json({
      partidoId,
      esCompetencia: Boolean(partido.competencia),
      canManageLineup,
      // En un amistoso cada equipo carga su formación aunque no gestione el partido.
      equiposFormacion,
      canManageSets,
      canSetResultado,
      canManageVideo,
      canBroadcast,
      canManage,
      canCaptureStatsLocal: canCaptureLocal,
      canCaptureStatsVisitante: canCaptureVisitante,
    });
  } catch (error) {
    console.error('Error al obtener mis permisos de partido:', error);
    return res.status(500).json({ message: 'Error al obtener permisos del partido' });
  }
});

export default router;
