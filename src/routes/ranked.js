import express from 'express';
import mongoose from 'mongoose';
import Partido from '../models/Partido/Partido.js';
import MatchTeam from '../models/Partido/MatchTeam.js';
import SetPartido from '../models/Partido/SetPartido.js';
import PlayerRating from '../models/Jugador/PlayerRating.js';
import Equipo from '../models/Equipo/Equipo.js';
import Jugador from '../models/Jugador/Jugador.js';
import Sede from '../models/Sede/Sede.js';
import RatingPeriodo from '../models/Jugador/RatingPeriodo.js';
import Competencia from '../models/Competencia/Competencia.js';
import Temporada from '../models/Competencia/Temporada.js';
import { normalizeEnum, reconstruirRating, reconstruirRatingPeriodo, resolveSnapshotOutcome, revertRankedResult } from '../services/ratingService.js';
import { obtenerLodDeJugador } from '../services/lodJugadorService.js';
import { competenciaDePartido } from '../services/rankedPartidoService.js';
import { marcadorDeSets } from '../utils/marcadorDeSets.js';
import { exigirTemporadaAbierta, temporadaPreviaDe, temporadasPrevias } from '../services/temporadasPrevias.js';
import { esPeriodoValido, periodoActual, periodoCerrado, rangoDePeriodo, temporadaDePeriodo } from '../utils/periodoRanked.js';
import JugadorPartido from '../models/Jugador/JugadorPartido.js';
import MatchPlayer from '../models/Partido/MatchPlayer.js';
import TimerManager from '../services/TimerManager.js';
import { estadoRecalculo, recalculateGlobalRanking, recalcularPeriodoDeCompetencia, recalcularPeriodos } from '../services/maintenanceService.js';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import { hasCompetenciaPermission } from '../services/competenciaPermissionService.js';
import {
  acumularHistorial,
  validarIdHistorial,
  parsearLimiteHistorial,
  recortarHistorial,
} from '../utils/historialRating.js';
import { EQUIPO_AZUL, EQUIPO_ROJO } from '../utils/equiposDeColor.js';

const router = express.Router();

// ---------------------------------------------------------------------------
// Permisos
//
// Los GET quedan públicos (leaderboard, perfiles, etc. los consume Public sin login).
// Toda mutación exige token + rol cargado desde la BD, y además:
//  - las que tocan una competencia (por body/query o por el partido) exigen permiso
//    sobre esa competencia (admin global, creador, administradores[] u org con permiso);
//  - las que no resuelven competencia, y las /dev/*, sólo las puede hacer un admin global.
// ---------------------------------------------------------------------------
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  return verificarToken(req, res, () => cargarRolDesdeBD(req, res, next));
});

const esAdminGlobal = (req) => req.user?.rol === 'admin';

const soloAdminGlobal = (req, res, next) => {
  if (esAdminGlobal(req)) return next();
  return res.status(403).json({ ok: false, error: 'Sólo un administrador global puede hacer esto' });
};

// La competencia sale de un solo lugar del request, el mismo que usa el handler (que la lee de
// req.competenciaRanked). Mirar body y query a la vez dejaba autorizar sobre una y operar en otra.
const competenciaDesde = (fuente) => (req) => {
  const { competenciaId, competition } = req[fuente] || {};
  const ids = [...new Set([competenciaId, competition].filter((v) => v && v !== 'null').map(String))];
  if (ids.length > 1) throw Object.assign(new Error('competenciaId y competition no coinciden'), { status: 400 });
  return ids[0] || null;
};
const competenciaDesdeBody = competenciaDesde('body');

const idONull = (v) => (!v || v === 'null' || v === 'global' ? null : v);

/**
 * Dónde vive el ranking que se pide. `season` es la temporada del ranking, un cuarto ('2027-Q1'); sin
 * ella es el histórico. Los cuartos anteriores a 2027 devuelven la tabla que la competencia tenía por
 * Temporada de torneo; también se acepta el id de esa Temporada.
 */
async function nivelDe(season, competenciaId) {
  if (!esPeriodoValido(season)) return { Modelo: PlayerRating, filtro: { temporadaId: idONull(season) }, periodo: null };
  const previa = await temporadaPreviaDe(idONull(competenciaId), season);
  return previa
    ? { Modelo: PlayerRating, filtro: { temporadaId: previa._id }, periodo: null }
    : { Modelo: RatingPeriodo, filtro: { periodo: season }, periodo: season };
}

/** Agrega al filtro que el jugador exista: los borrados dejaban filas "Desconocido" ocupando un puesto. */
async function soloJugadoresExistentes(Modelo, filtro) {
  const ids = await Modelo.distinct('playerId', filtro);
  const existentes = new Set((await Jugador.distinct('_id', { _id: { $in: ids } })).map(String));
  const borrados = ids.filter((id) => !existentes.has(String(id)));
  return borrados.length ? { ...filtro, playerId: { $nin: borrados } } : filtro;
}

/** Lo mismo para modificarla: rechaza (409) las temporadas terminadas. */
async function nivelEditable(season, competenciaId) {
  const nivel = await nivelDe(season, competenciaId);
  await exigirTemporadaAbierta(nivel.filtro);
  return nivel;
}

// Un partido rankea sólo si su competencia tiene activado el ranking.
async function errorSiRankedDesactivado(competenciaId) {
  if (!competenciaId) return null;
  const comp = await Competencia.findById(competenciaId).select('rankedEnabled').lean();
  return comp?.rankedEnabled ? null : 'Esta competencia no tiene activado el ranking';
}

const competenciaDesdePartido = async (req) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return null;
  const partido = await Partido.findById(req.params.id).select('competencia').lean();
  return partido?.competencia ? String(partido.competencia) : null;
};

const competenciaDesdeMatchPlayer = async (req) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return null;
  const mp = await MatchPlayer.findById(req.params.id).select('competenciaId partidoId').lean();
  if (!mp) return null;
  if (mp.competenciaId) return String(mp.competenciaId);
  const partido = await Partido.findById(mp.partidoId).select('competencia').lean();
  return partido?.competencia ? String(partido.competencia) : null;
};

// Sin competencia resoluble => sólo admin global.
const permisoCompetencia = (resolver, permission) => async (req, res, next) => {
  try {
    const competenciaId = await resolver(req);
    req.competenciaRanked = competenciaId;
    if (!competenciaId) return soloAdminGlobal(req, res, next);
    const ok = await hasCompetenciaPermission({
      competenciaId,
      usuarioId: req.user?.uid,
      rolGlobal: req.user?.rol,
      permission,
    });
    if (!ok) return res.status(403).json({ ok: false, error: 'No tenés permisos sobre esta competencia' });
    return next();
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ ok: false, error: error.message });
    console.error('Error validando permisos de ranked:', error);
    return res.status(500).json({ ok: false, error: 'Error interno validando permisos' });
  }
};

const permisoPartido = permisoCompetencia(competenciaDesdePartido, 'match.resultado');
const permisoRatingsBody = permisoCompetencia(competenciaDesdeBody, 'stats.edit');
const permisoRatingsQuery = permisoCompetencia(competenciaDesde('query'), 'stats.edit');

// Si se manda cancha junto con sede, valida que pertenezca a esa sede (misma regla que el pre-save hook de Partido,
// que no corre en updates vía findByIdAndUpdate).
async function validarCanchaDeSede(sedeId, cancha) {
  if (!sedeId || !cancha) return null;
  const sedeDoc = await Sede.findById(sedeId).select('canchas');
  if (sedeDoc && sedeDoc.canchas.length > 0 && !sedeDoc.canchas.includes(cancha)) {
    return `La cancha "${cancha}" no pertenece a la sede seleccionada`;
  }
  return null;
}

function responderErrorRecalculo(res, err) {
  if (err.status !== 409) console.error('Error recalculando el ranking:', err);
  res.status(err.status || 500).json({ ok: false, error: err.message, message: err.message });
}

/**
 * @swagger
 * /api/ranked/recalculate-global:
 *   post:
 *     summary: Recalcula el Ranking Global (Level 1) desde cero basado en el histórico.
 *     tags: [Ranked]
 *     security:
 *       - bearerAuth: []
 */
router.post('/recalculate-global', soloAdminGlobal, async (req, res) => {
  try {
    if (req.user?.rol !== 'admin') {
      return res.status(403).json({ error: 'No tienes permisos de Administrador Global' });
    }
    
    const result = await recalculateGlobalRanking();
    res.json({
      message: 'Recalculación de Ranking Global completada exitosamente.',
      data: result
    });
  } catch (err) {
    responderErrorRecalculo(res, err);
  }
});

/**
 * @swagger
 * /api/ranked/recalculate-periods:
 *   post:
 *     summary: Rehace los rankings por cuarto del año (global y de cada competencia) desde los partidos.
 *     tags: [Ranked]
 *     security:
 *       - bearerAuth: []
 */
router.post('/recalculate-periods', soloAdminGlobal, async (req, res) => {
  try {
    res.json({ message: 'Rankings por cuarto recalculados.', data: await recalcularPeriodos() });
  } catch (err) {
    responderErrorRecalculo(res, err);
  }
});

/**
 * @swagger
 * /api/ranked/recalculate-status:
 *   get:
 *     summary: Recálculo del ranking en curso (con su avance) y resultado del último.
 *     tags: [Ranked]
 *     security:
 *       - bearerAuth: []
 */
router.get('/recalculate-status', verificarToken, cargarRolDesdeBD, soloAdminGlobal, (req, res) => res.json(estadoRecalculo()));

function ensureArray(arr) { return Array.isArray(arr) ? arr : []; }

async function syncJugadorPartidoFromTeams(partido, creadoPor = 'ranked-mvp') {
  if (!partido) return;
  const partidoId = (partido._id || partido).toString();
  const teams = await MatchTeam.find({ partidoId }).lean();
  if (!teams || !teams.length) return;

  const localId = partido.equipoLocal?.toString?.();
  const visitId = partido.equipoVisitante?.toString?.();
  const currentPlayers = [];
  const ops = [];

  for (const t of teams) {
    const equipo = t.color === 'rojo' ? localId : t.color === 'azul' ? visitId : undefined;
    if (!equipo) continue;
    for (const pid of (Array.isArray(t.players) ? t.players : [])) {
      const playerId = pid?.toString?.();
      if (!playerId) continue;
      currentPlayers.push(playerId);
      ops.push({
        updateOne: {
          filter: { partido: partidoId, jugador: playerId },
          update: { 
            $set: { equipo, rol: 'jugador', estado: 'aceptado', confirmoAsistencia: true },
            $setOnInsert: { creadoPor }
          },
          upsert: true,
        }
      });
    }
  }

  // Remove players no longer in teams
  await JugadorPartido.deleteMany({ partido: partidoId, jugador: { $nin: currentPlayers } });

  if (ops.length > 0) {
    try {
      await JugadorPartido.bulkWrite(ops, { ordered: false });
    } catch (e) {
      // non-fatal
    }
  }
}

async function syncMatchPlayersFromTeams(partido) {
  // Con el rating aplicado, estas filas son lo que permite revertirlo: no se tocan hasta entonces.
  if (!partido || partido.rankedMeta?.applied) return;
  const partidoId = (partido._id || partido).toString();
  const teams = await MatchTeam.find({ partidoId }).lean();
  if (!teams || !teams.length) return;

  const modalidad = normalizeEnum(partido.rankedMeta?.modalidad || partido.modalidad);
  const categoria = normalizeEnum(partido.rankedMeta?.categoria || partido.categoria);
  const competenciaId = partido.competencia?._id || partido.competencia || null;
  const temporadaId = null;
  const currentPlayers = [];
  const ops = [];

  for (const t of teams) {
    const color = t.color;
    for (const pid of (Array.isArray(t.players) ? t.players : [])) {
      const playerId = pid?.toString?.();
      if (!playerId) continue;
      currentPlayers.push(playerId);
      ops.push({
        updateOne: {
          filter: { partidoId, playerId, temporadaId, competenciaId },
          update: {
            $setOnInsert: { competenciaId, temporadaId, modalidad, categoria },
            $set: { teamColor: color },
          },
          upsert: true,
        }
      });
    }
  }

  await MatchPlayer.deleteMany({ partidoId, temporadaId, playerId: { $nin: currentPlayers } });

  if (ops.length) {
    try {
      await MatchPlayer.bulkWrite(ops, { ordered: false });
    } catch (e) {
      console.error('[syncMatchPlayersFromTeams] bulkWrite error', e);
    }
  }
}

const CAMPOS_CONFIG = [
  'matchDuration', 'setDuration', 'suddenDeathLimit', 'useSuddenDeath', 'autoPauseGlobal', 'enableCountdown',
  'enableWhistle', 'voiceVolume', 'buzzerVolume', 'voiceRate', 'voiceIndex',
];

// Create ranked match with team assignments (cap 9 per side)
router.post('/match', permisoCompetencia(competenciaDesdeBody, 'match.resultado'), async (req, res) => {
  try {
    const competenciaId = req.competenciaRanked;
    const temporadaId = idONull(req.body.temporadaId) || undefined;
    const { modalidad: rawMod, categoria: rawCat, fecha, equipoLocal, equipoVisitante, rojoPlayers = [], azulPlayers = [], meta = {}, sede, cancha } = req.body;
    // Quién lo carga sale de la sesión, nunca del body: `creadoPor` da permiso sobre el partido.
    const creadoPor = req.user.uid;
    const rojo = ensureArray(rojoPlayers);
    const azul = ensureArray(azulPlayers);
    const modalidad = normalizeEnum(rawMod);
    const categoria = normalizeEnum(rawCat);

    if (rojo.length > 9 || azul.length > 9) {
      return res.status(400).json({ ok: false, error: 'Máximo 9 jugadores por equipo' });
    }

    const desactivado = await errorSiRankedDesactivado(competenciaId);
    if (desactivado) return res.status(409).json({ ok: false, error: desactivado, codigo: 'RANKED_DESACTIVADO' });
    if (temporadaId) {
      const temporada = mongoose.isValidObjectId(temporadaId)
        ? await Temporada.findById(temporadaId).select('competencia').lean()
        : null;
      if (!temporada || String(temporada.competencia) !== String(competenciaId)) {
        return res.status(400).json({ ok: false, error: 'La temporada no pertenece a la competencia' });
      }
    }
    // De meta sólo se acepta la configuración de la mesa: el resto lo define el servidor.
    const config = Object.fromEntries(CAMPOS_CONFIG.filter((c) => meta?.[c] !== undefined).map((c) => [c, meta[c]]));

    // Ensure placeholder teams if not provided
    let localId = equipoLocal;
    let visitanteId = equipoVisitante;
    const ensureEquipo = async (nombre) => {
      let eq = await Equipo.findOne({ nombre }).lean();
      if (!eq) {
        const nuevo = await Equipo.create({ nombre, creadoPor, administradores: [] });
        return nuevo._id;
      }
      return eq._id;
    };
    if (!localId || !mongoose.isValidObjectId(localId)) {
      localId = await ensureEquipo(EQUIPO_ROJO);
    }
    if (!visitanteId || !mongoose.isValidObjectId(visitanteId)) {
      visitanteId = await ensureEquipo(EQUIPO_AZUL);
    }

    // Competencia is optional; set only if valid ObjectId
    const partidoPayload = {
      modalidad,
      categoria,
      fecha: fecha ? new Date(fecha) : new Date(),
      equipoLocal: localId,
      equipoVisitante: visitanteId,
      creadoPor,
      isRanked: true,
      rankedMeta: { modalidad, categoria, teamColors: { local: 'rojo', visitante: 'azul' }, temporadaId, ...config }
    };
    if (competenciaId && mongoose.isValidObjectId(competenciaId)) {
      partidoPayload.competencia = competenciaId;
    }
    if (sede && mongoose.isValidObjectId(sede)) {
      const canchaError = await validarCanchaDeSede(sede, cancha);
      if (canchaError) return res.status(400).json({ ok: false, error: canchaError });
      partidoPayload.sede = sede;
      if (cancha) partidoPayload.cancha = cancha;
    }

    const partido = await Partido.create(partidoPayload);

    const rojoValid = rojo.filter(id => mongoose.isValidObjectId(id));
    const azulValid = azul.filter(id => mongoose.isValidObjectId(id));
    await MatchTeam.create({ partidoId: partido._id, color: 'rojo', players: rojoValid });
    await MatchTeam.create({ partidoId: partido._id, color: 'azul', players: azulValid });

    // Mirror initial assignment to JugadorPartido
    try { await syncJugadorPartidoFromTeams(partido, creadoPor); } catch (e) { console.error('[ranked] espejo MatchTeam -> JugadorPartido/MatchPlayer falló:', e.message); }
    // Upsert placeholder MatchPlayer entries (teamColor and context)
    try { await syncMatchPlayersFromTeams(partido); } catch (e) { console.error('[ranked] espejo MatchTeam -> JugadorPartido/MatchPlayer falló:', e.message); }

    res.status(201).json({ ok: true, partidoId: partido._id });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Reassign teams (cap 9 per side)
router.post('/match/:id/assign', permisoPartido, async (req, res) => {
  try {
    const { rojoPlayers = [], azulPlayers = [] } = req.body;
    const partidoId = req.params.id;
    const rojo = ensureArray(rojoPlayers);
    const azul = ensureArray(azulPlayers);

    if (rojo.length > 9 || azul.length > 9) {
      return res.status(400).json({ ok: false, error: 'Máximo 9 jugadores por equipo' });
    }

    const rojoValid = rojo.filter(id => mongoose.isValidObjectId(id));
    const azulValid = azul.filter(id => mongoose.isValidObjectId(id));
    await MatchTeam.updateOne({ partidoId, color: 'rojo' }, { $set: { players: rojoValid } }, { upsert: true });
    await MatchTeam.updateOne({ partidoId, color: 'azul' }, { $set: { players: azulValid } }, { upsert: true });
    // Mirror to JugadorPartido so stats UI works
    try {
      const partido = await Partido.findById(partidoId);
      await syncJugadorPartidoFromTeams(partido, partido.creadoPor);
      await syncMatchPlayersFromTeams(partido);
    } catch (e) { console.error('[ranked] espejo MatchTeam -> JugadorPartido/MatchPlayer falló:', e.message); }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Update match timer state (to sync with Mesa de Control)
router.post('/match/:id/start-timer', permisoPartido, async (req, res) => {
  try {
    const partidoId = req.params.id;
    const { startTime, timerMatchValue = 1200 } = req.body;
    
    const update = {
      estado: 'en_juego',
      timerMatchRunning: true,
      timerMatchLastUpdate: new Date(),
      timerMatchValue,
      'rankedMeta.startTime': startTime ? new Date(startTime) : new Date()
    };

    const previo = await Partido.findById(partidoId).select('estado').lean();
    if (!previo) return res.status(404).json({ ok: false, error: 'Partido no encontrado' });
    if (previo.estado === 'finalizado' || previo.estado === 'cancelado') {
      return res.status(409).json({ ok: false, error: `El partido está ${previo.estado}: no se puede volver a iniciar` });
    }
    const partido = await Partido.findByIdAndUpdate(partidoId, { $set: update }, { new: true });

    // Sincronizar con el TimerManager de sockets
    try {
      await TimerManager.startMatch(partidoId);
    } catch (e) {
      console.error('[Ranked] Failed to sync TimerManager on start-timer:', e.message);
    }

    res.json({ ok: true, partido });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Update match config (timers, sudden death, etc)
router.put('/match/:id/config', permisoPartido, async (req, res) => {
  try {
    const partidoId = req.params.id;
    const { 
      matchDuration, 
      setDuration, 
      suddenDeathLimit, 
      useSuddenDeath, 
      autoPauseGlobal,
      enableCountdown,
      enableWhistle,
      voiceVolume,
      buzzerVolume,
      voiceRate,
      voiceIndex
    } = req.body;

    const update = {};
    if (typeof matchDuration === 'number') {
      update['timerMatchValue'] = matchDuration;
      update['rankedMeta.matchDuration'] = matchDuration;
    }
    if (typeof setDuration === 'number') {
      update['rankedMeta.setDuration'] = setDuration;
    }
    if (typeof suddenDeathLimit === 'number') {
      update['rankedMeta.suddenDeathLimit'] = suddenDeathLimit;
    }
    if (typeof useSuddenDeath === 'boolean') {
      update['rankedMeta.useSuddenDeath'] = useSuddenDeath;
    }
    if (typeof autoPauseGlobal === 'boolean') {
      update['rankedMeta.autoPauseGlobal'] = autoPauseGlobal;
    }

    // Audio Settings
    if (typeof enableCountdown === 'boolean') update['rankedMeta.enableCountdown'] = enableCountdown;
    if (typeof enableWhistle === 'boolean') update['rankedMeta.enableWhistle'] = enableWhistle;
    if (typeof voiceVolume === 'number') update['rankedMeta.voiceVolume'] = voiceVolume;
    if (typeof buzzerVolume === 'number') update['rankedMeta.buzzerVolume'] = buzzerVolume;
    if (typeof voiceRate === 'number') update['rankedMeta.voiceRate'] = voiceRate;
    if (typeof voiceIndex === 'number') update['rankedMeta.voiceIndex'] = voiceIndex;

    const partido = await Partido.findByIdAndUpdate(
      partidoId,
      { $set: update },
      { new: true }
    );

    if (!partido) return res.status(404).json({ ok: false, error: 'Partido no encontrado' });

    res.json({ ok: true, rankedMeta: partido.rankedMeta });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Set/actualizar sede y cancha de un partido ranked (dónde se está jugando)
router.put('/match/:id/location', permisoPartido, async (req, res) => {
  try {
    const partidoId = req.params.id;
    const { sede, cancha } = req.body;

    if (sede && !mongoose.isValidObjectId(sede)) {
      return res.status(400).json({ ok: false, error: 'sede inválida' });
    }

    const canchaError = await validarCanchaDeSede(sede, cancha);
    if (canchaError) return res.status(400).json({ ok: false, error: canchaError });

    const partido = await Partido.findByIdAndUpdate(
      partidoId,
      { $set: { sede: sede || null, cancha: cancha || null } },
      { new: true }
    ).populate('sede', 'nombre canchas');

    if (!partido) return res.status(404).json({ ok: false, error: 'Partido no encontrado' });

    res.json({ ok: true, sede: partido.sede, cancha: partido.cancha });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Get match ranked detail
router.get('/match/:id', async (req, res) => {
  try {
    const partidoId = req.params.id;
    const partido = await Partido.findById(partidoId).lean();
    if (!partido) return res.status(404).json({ ok: false, error: 'Partido no encontrado' });
    
    const [teams, players, sets] = await Promise.all([
      MatchTeam.find({ partidoId }).populate('players').lean(),
      MatchPlayer.find({ partidoId }).populate('playerId').lean(),
      SetPartido.find({ partido: partidoId }).sort('numeroSet').lean()
    ]);
    
    res.json({ ok: true, partido, teams, players, sets });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * Guarda los sets que manda la consola sin cambiarles el _id: de ellos cuelgan estadísticas,
 * eventos y planillas. Se emparejan por _id y, si no lo traen, por número. Los que no vienen se
 * borran. `time` es el tiempo de partido (ms) en que terminó el set.
 */
async function guardarSets({ partidoId, sets, suddenDeathLimit, creadoPor }) {
  const existentes = await SetPartido.find({ partido: partidoId }).lean();
  const libres = new Map(existentes.map((s) => [String(s._id), s]));
  const tomar = (s) => {
    if (s) libres.delete(String(s._id));
    return s;
  };
  const elegidos = sets.map((s) => tomar(libres.get(String(s._id))));
  sets.forEach((_, i) => {
    if (!elegidos[i]) elegidos[i] = tomar([...libres.values()].find((s) => s.numeroSet === i + 1));
  });

  await SetPartido.deleteMany({ _id: { $in: [...libres.keys()] } });
  // El número es único por partido: los que cambian se corren primero fuera de rango.
  const movidos = elegidos.filter((s, i) => s && s.numeroSet !== i + 1).map((s) => s._id);
  if (movidos.length) await SetPartido.updateMany({ _id: { $in: movidos } }, { $inc: { numeroSet: 1000 } });

  await SetPartido.bulkWrite(sets.map((s, i) => {
    const datos = { numeroSet: i + 1, ganadorSet: s.winner, estadoSet: 'finalizado', 'meta.matchRelativeTime': s.time };
    const duracion = Math.round((s.time - (i > 0 ? sets[i - 1].time : 0)) / 1000);
    // Un tiempo que no avanza es que la consola no lo midió: no se pisa el que ya estaba.
    if (duracion > 0) Object.assign(datos, { duracionReal: duracion, suddenDeathMode: duracion > suddenDeathLimit });
    return elegidos[i]
      ? { updateOne: { filter: { _id: elegidos[i]._id }, update: { $set: datos } } }
      : { updateOne: { filter: { partido: partidoId, numeroSet: i + 1 }, update: { $set: datos, $setOnInsert: { creadoPor } }, upsert: true } };
  }));
}

/** Planteles de un partido desde sus convocados (hasta 9 por lado). */
async function equiposDesdeConvocados(partido) {
  const jps = await JugadorPartido.find({ partido: partido._id, estado: 'aceptado', rol: 'jugador' }).lean();
  const delEquipo = (equipo) => jps
    .filter((jp) => equipo && String(jp.equipo) === String(equipo))
    .map((jp) => jp.jugador?.toString()).filter(Boolean).slice(0, 9);
  return { rojo: delEquipo(partido.equipoLocal), azul: delEquipo(partido.equipoVisitante) };
}

async function guardarEquipos(partido, { rojo, azul }) {
  const partidoId = partido._id;
  await MatchTeam.updateOne({ partidoId, color: 'rojo' }, { $set: { players: rojo } }, { upsert: true });
  await MatchTeam.updateOne({ partidoId, color: 'azul' }, { $set: { players: azul } }, { upsert: true });
  try {
    await syncJugadorPartidoFromTeams(partido, partido.creadoPor);
    await syncMatchPlayersFromTeams(partido);
  } catch (e) { console.error('[ranked] espejo MatchTeam -> JugadorPartido/MatchPlayer falló:', e.message); }
}

// Finaliza (o corrige) un partido y aplica el ranking. Primero se valida todo y recién después se
// revierte lo anterior: un pedido rechazado no puede dejar el rating a medias.
router.post('/match/:id/finalize', permisoPartido, async (req, res) => {
  try {
    const partidoId = req.params.id;
    const partido = await Partido.findById(partidoId);
    if (!partido) return res.status(404).json({ ok: false, error: 'Partido no encontrado' });
    if (!partido.isRanked) return res.status(400).json({ ok: false, error: 'Partido no es ranked' });

    // El marcador final NO se toma del cliente: sale siempre de los sets, para que la regla de
    // puntos por modalidad sea la del backend.
    const { sets, afkPlayers, startTime, rojoPlayers, azulPlayers } = req.body || {};
    // Quién lo carga sale de la sesión, nunca del body: `creadoPor` da permiso sobre el partido.
    const creadoPor = req.user.uid;
    const traeSets = Array.isArray(sets) && sets.length > 0;

    // 1. Validar
    if (traeSets && sets.some((s) => !['local', 'visitante', 'empate'].includes(s?.winner))) {
      return res.status(400).json({ ok: false, error: 'Hay sets sin ganador' });
    }
    if (partido.fase) {
      const faseDoc = await mongoose.model('Fase').findById(partido.fase).lean();
      const marcador = marcadorDeSets(
        traeSets
          ? sets.map((s) => ({ ganadorSet: s.winner, estadoSet: 'finalizado' }))
          : await SetPartido.find({ partido: partidoId }).lean(),
        partido.modalidad,
      );
      if (faseDoc?.tipo === 'playoff' && marcador.local === marcador.visitante) {
        return res.status(400).json({ ok: false, error: 'Empates no permitidos en playoff' });
      }
    }

    const validos = (ids) => ensureArray(ids).filter((id) => mongoose.isValidObjectId(id));
    const hayJugadores = (e) => e.rojo.length + e.azul.length > 0;
    let equipos = { rojo: validos(rojoPlayers), azul: validos(azulPlayers) };
    let equiposNuevos = true;
    if (!hayJugadores(equipos)) {
      const guardados = await MatchTeam.find({ partidoId }).lean();
      const de = (color) => (guardados.find((e) => e.color === color)?.players || []).map(String);
      equipos = { rojo: de('rojo'), azul: de('azul') };
      equiposNuevos = !hayJugadores(equipos);
      if (equiposNuevos) equipos = await equiposDesdeConvocados(partido);
    }
    if (!hayJugadores(equipos)) {
      return res.status(400).json({ ok: false, error: 'No hay jugadores asignados. Guardá equipos antes de finalizar.' });
    }
    if (equipos.rojo.length > 9 || equipos.azul.length > 9) {
      return res.status(400).json({ ok: false, error: 'Máximo 9 jugadores por equipo' });
    }

    // 2. Revertir lo que ya hubiera sumado
    await revertRankedResult(partidoId);
    partido.rankedMeta = partido.rankedMeta || {};
    partido.rankedMeta.applied = false;
    partido.rankedMeta.snapshot = undefined;
    partido.ratingDeltas = [];
    // Se guarda ya: si algo falla más abajo, el partido tiene que figurar como no aplicado.
    await Partido.updateOne(
      { _id: partidoId },
      { $set: { 'rankedMeta.applied': false, ratingDeltas: [] }, $unset: { 'rankedMeta.snapshot': 1 } },
    );

    // 3. Guardar lo nuevo
    if (equiposNuevos) await guardarEquipos(partido, equipos);
    if (traeSets) {
      await guardarSets({ partidoId, sets, suddenDeathLimit: partido.rankedMeta.suddenDeathLimit || 180, creadoPor });
    }
    if (startTime) partido.rankedMeta.startTime = new Date(startTime);
    partido.rankedMeta.endTime = new Date();
    if (Array.isArray(afkPlayers)) partido.rankedMeta.afkPlayers = validos(afkPlayers);

    // 4. Finalizar: guarda el marcador de los sets y el hook de Partido aplica el ranking.
    partido.marcadorModificadoManualmente = false;
    partido.estado = 'finalizado';
    await partido.recalcularMarcador();

    // Post-save hook will apply ranking and snapshot to MatchPlayer; reload for response
    const updated = await Partido.findById(partidoId).lean();
    const teamsAfter = await MatchTeam.find({ partidoId }).lean();
    const matchPlayersAfter = await MatchPlayer.find({ partidoId }).lean();
    const totalPlayersAfter = (teamsAfter || []).reduce((sum, t) => sum + (Array.isArray(t.players) ? t.players.length : 0), 0);
    const deltaCount = matchPlayersAfter.filter(mp => typeof mp.delta === 'number').length;

    res.json({
      ok: true,
      rankedMeta: updated?.rankedMeta,
      ratingDeltas: updated?.ratingDeltas,
      debug: {
        teams: teamsAfter.length,
        totalPlayers: totalPlayersAfter,
        matchPlayers: matchPlayersAfter.length,
        withDelta: deltaCount
      }
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// List per-match player snapshots
router.get('/match/:id/players', async (req, res) => {
  try {
    const partidoId = req.params.id;
    const partido = await Partido.findById(partidoId).lean();
    if (!partido) return res.status(404).json({ ok: false, error: 'Partido no encontrado' });
    const players = await MatchPlayer.find({ partidoId }).populate('playerId').lean();
    res.json({ ok: true, items: players });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Player rating
/**
 * GET /api/ranked/equipos/:equipoId/ratings
 *
 * El rating de todo el plantel de un equipo, en una sola consulta.
 *
 * Ya existía /players/:playerId/rating, pero un panel de DT que quiere la columna de rating en
 * su lista de jugadores tendría que llamarlo una vez por jugador: veinte requests contra un
 * backend con cold starts para pintar una tabla. Acá son tres consultas, sin importar el
 * tamaño del plantel.
 *
 * Devuelve TODOS los buckets de cada jugador (global, por competencia, por temporada, por
 * modalidad y categoría) sin aplanarlos: cuál es "el" rating depende de qué esté mirando el
 * DT, y esa decisión es de la pantalla, no de la API.
 */
router.get('/equipos/:equipoId/ratings', verificarToken, async (req, res) => {
  try {
    const { equipoId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(equipoId)) {
      return res.status(400).json({ ok: false, error: 'equipoId inválido' });
    }

    const JugadorEquipo = (await import('../models/Jugador/JugadorEquipo.js')).default;

    // Sólo el plantel vigente: un contrato dado de baja no es parte del equipo hoy.
    const contratos = await JugadorEquipo.find({ equipo: equipoId, estado: 'aceptado' })
      .select('jugador')
      .lean();

    const jugadorIds = [...new Set(contratos.map((c) => String(c.jugador)))];
    if (jugadorIds.length === 0) return res.json({ ok: true, jugadores: [] });

    const [jugadores, ratings] = await Promise.all([
      Jugador.find({ _id: { $in: jugadorIds } }).select('nombre apellido alias foto').lean(),
      PlayerRating.find({ playerId: { $in: jugadorIds } })
        .select('playerId competenciaId temporadaId modalidad categoria rating matchesPlayed wins losses draws lastDelta')
        .lean(),
    ]);

    const porJugador = new Map(jugadorIds.map((id) => [id, []]));
    for (const r of ratings) {
      porJugador.get(String(r.playerId))?.push({
        competenciaId: r.competenciaId ? String(r.competenciaId) : null,
        temporadaId: r.temporadaId ? String(r.temporadaId) : null,
        modalidad: r.modalidad ?? null,
        categoria: r.categoria ?? null,
        rating: r.rating,
        matchesPlayed: r.matchesPlayed,
        wins: r.wins,
        losses: r.losses,
        draws: r.draws,
        lastDelta: r.lastDelta,
      });
    }

    const salida = jugadores.map((j) => ({
      _id: String(j._id),
      nombre: j.alias || [j.nombre, j.apellido].filter(Boolean).join(' ').trim() || 'Jugador',
      foto: j.foto ?? null,
      ratings: porJugador.get(String(j._id)) ?? [],
    }));

    return res.json({ ok: true, jugadores: salida });
  } catch (err) {
    console.error('Error obteniendo ratings del equipo:', err);
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/players/:playerId/rating', async (req, res) => {
  try {
    const { playerId } = req.params;
    const { competition: competenciaId, season: temporadaId, modalidad, categoria } = req.query;
    const q = { playerId };
    if (competenciaId) q.competenciaId = competenciaId;
    if (temporadaId) q.temporadaId = temporadaId;
    if (modalidad) q.modalidad = normalizeEnum(modalidad);
    if (categoria) q.categoria = normalizeEnum(categoria);
    const pr = await PlayerRating.find(q).lean();
    res.json({ ok: true, items: pr });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Get player rating detail with match history
router.get('/players/:playerId/detail', async (req, res) => {
  try {
    const { playerId } = req.params;
    const { competition: competenciaId, season: temporadaId, modalidad, categoria } = req.query;
    
    const { Modelo, filtro, periodo } = await nivelDe(temporadaId, competenciaId);
    const base = { playerId, competenciaId: idONull(competenciaId) };
    if (idONull(modalidad)) base.modalidad = normalizeEnum(modalidad);
    if (idONull(categoria)) base.categoria = normalizeEnum(categoria);

    const rating = await Modelo.findOne({ ...base, ...filtro }).populate('playerId', 'nombre').lean();

    // Las filas de MatchPlayer se guardan por nivel. Las de un cuarto son las del histórico de esos
    // partidos, con el rating que el jugador llevaba en el cuarto.
    const historyQuery = { ...base, temporadaId: periodo ? null : filtro.temporadaId };
    const enPeriodo = new Map();
    if (periodo) {
      let actual = rating?.ratingInicial;
      for (const p of rating?.partidos || []) {
        const post = Math.round((actual + p.delta) * 10) / 10;
        enPeriodo.set(String(p.partidoId), { preRating: actual, postRating: post, delta: p.delta, outcome: p.outcome });
        actual = post;
      }
      historyQuery.partidoId = { $in: [...enPeriodo.keys()] };
      if (rating) delete rating.partidos;
    }
    const filas = await MatchPlayer.find(historyQuery).populate('partidoId').sort({ createdAt: -1 }).lean();
    const history = filas.map((h) => ({ ...h, ...enPeriodo.get(String(h.partidoId?._id)) }));

    // Calculate teammate synergies and rivalries
    const teammateStats = {};
    const rivalStats = {};
    const matchIds = history.map(h => h.partidoId?._id || h.partidoId).filter(Boolean);
    
    if (matchIds.length > 0) {
      const allParticipants = await MatchPlayer.find({ 
        partidoId: { $in: matchIds },
        competenciaId: historyQuery.competenciaId,
        temporadaId: historyQuery.temporadaId
      }).populate('playerId', 'nombre').lean();

      for (const h of history) {
        const pId = h.partidoId?._id || h.partidoId;
        const outcome = resolveSnapshotOutcome(h);
        const isWin = outcome === 'win';
        const isDraw = outcome === 'draw';
        
        // Find participants in the same match
        const participants = allParticipants.filter(p => p.partidoId.toString() === pId.toString());

        for (const p of participants) {
          const tId = p.playerId?._id?.toString();
          if (!tId || tId === playerId) continue;
          
          if (p.teamColor === h.teamColor) {
            // Teammate
            if (!teammateStats[tId]) {
              teammateStats[tId] = { 
                id: tId, 
                name: p.playerId?.nombre || 'Desconocido', 
                matches: 0, 
                wins: 0,
                draws: 0,
                matchIds: []
              };
            }
            teammateStats[tId].matches++;
            teammateStats[tId].matchIds.push(pId.toString());
            if (isWin) teammateStats[tId].wins++;
            if (isDraw) teammateStats[tId].draws++;
          } else {
            // Rival
            if (!rivalStats[tId]) {
              rivalStats[tId] = { 
                id: tId, 
                name: p.playerId?.nombre || 'Desconocido', 
                matches: 0, 
                wins: 0,
                draws: 0,
                matchIds: []
              };
            }
            rivalStats[tId].matches++;
            rivalStats[tId].matchIds.push(pId.toString());
            if (isWin) rivalStats[tId].wins++;
            if (isDraw) rivalStats[tId].draws++;
          }
        }
      }
    }

    const synergy = Object.values(teammateStats)
      .map(s => ({
        ...s,
        losses: Math.max(0, s.matches - s.wins - (s.draws || 0)),
        winrate: (s.wins / s.matches) * 100
      }))
      .sort((a, b) => b.matches - a.matches || b.winrate - a.winrate);

    const rivalry = Object.values(rivalStats)
      .map(s => ({
        ...s,
        losses: Math.max(0, s.matches - s.wins - (s.draws || 0)),
        winrate: (s.wins / s.matches) * 100
      }))
      .sort((a, b) => b.matches - a.matches || a.winrate - b.winrate);

    res.json({ ok: true, rating, history, synergy, rivalry });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Rankings, partidos y lobbies de LoD de un jugador (Manager: Estadísticas, Partidos e Inicio).
router.get('/players/:playerId/lod', verificarToken, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.playerId)) {
    return res.status(400).json({ ok: false, error: 'id de jugador inválido' });
  }
  try {
    res.json(await obtenerLodDeJugador(req.params.playerId));
  } catch (err) {
    console.error('Error obteniendo LoD del jugador:', err);
    res.status(500).json({ ok: false, error: 'Error al obtener los datos de LoD' });
  }
});

router.get('/players/:playerId/rank-context', async (req, res) => {
  try {
    const { playerId } = req.params;
    const { competition: competenciaId, season: temporadaId, modalidad, categoria } = req.query;

    const q = {};
    if (competenciaId && competenciaId !== 'null' && competenciaId !== '') {
      q.competenciaId = competenciaId;
    } else {
      q.competenciaId = null;
    }

    const { Modelo, filtro } = await nivelDe(temporadaId, competenciaId);
    Object.assign(q, filtro);
    if (modalidad) q.modalidad = normalizeEnum(modalidad);
    if (categoria) q.categoria = normalizeEnum(categoria);

    Object.assign(q, await soloJugadoresExistentes(Modelo, q));

    // Get the player's rating first
    const playerRating = await Modelo.findOne({ ...q, playerId })
      .select('-partidos')
      .populate('playerId', 'nombre foto')
      .lean();
    if (!playerRating) {
      return res.json({ ok: true, rank: null, context: [] });
    }

    // Get the rank (count how many have higher rating)
    const rank = await Modelo.countDocuments({
      ...q,
      rating: { $gt: playerRating.rating }
    }) + 1;

    // Get 3 above and 3 below using stable sort (rating DESC, _id ASC)
    // To get above: (rating > current) OR (rating == current AND _id < current)
    const above = await Modelo.find({
      ...q,
      $or: [
        { rating: { $gt: playerRating.rating } },
        { rating: playerRating.rating, _id: { $lt: playerRating._id } }
      ]
    })
    .sort({ rating: 1, _id: -1 }) // Closest first
    .limit(3)
    .select('-partidos')
    .populate('playerId', 'nombre foto')
    .lean();

    // To get below: (rating < current) OR (rating == current AND _id > current)
    const below = await Modelo.find({
      ...q,
      $or: [
        { rating: { $lt: playerRating.rating } },
        { rating: playerRating.rating, _id: { $gt: playerRating._id } }
      ]
    })
    .sort({ rating: -1, _id: 1 }) // Closest first
    .limit(3)
    .select('-partidos')
    .populate('playerId', 'nombre foto')
    .lean();

    // Combine all to calculate individual ranks
    const allContext = [...above, playerRating, ...below];
    
    // Function to get rank for a specific rating
    const getRankForRating = async (r) => {
      return await Modelo.countDocuments({
        ...q,
        rating: { $gt: r }
      }) + 1;
    };

    // Build the final context with real ranks
    const contextPromises = allContext.map(async (p) => {
      const pRank = await getRankForRating(p.rating);
      return {
        ...p,
        rank: pRank,
        isCurrent: p.playerId?._id?.toString() === playerId || p.playerId?.toString() === playerId
      };
    });

    const finalContext = await Promise.all(contextPromises);
    // Final sort to ensure they are displayed from best to worst
    finalContext.sort((a, b) => b.rating - a.rating || (a._id.toString() < b._id.toString() ? -1 : 1));

    res.json({ ok: true, rank, context: finalContext });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Force recalculate a single player's rating based on their MatchPlayer history
router.post('/players/:playerId/recalculate', permisoRatingsBody, async (req, res) => {
  try {
    const { modalidad, categoria } = req.body;
    if (!modalidad || !categoria) {
      return res.status(400).json({ ok: false, error: 'Se requiere modalidad y categoria' });
    }
    const { filtro, periodo } = await nivelEditable(req.body.season || req.body.temporadaId, req.competenciaRanked);
    const pr = await (periodo ? reconstruirRatingPeriodo : reconstruirRating)({
      playerId: req.params.playerId,
      competenciaId: req.competenciaRanked,
      ...filtro,
      modalidad: normalizeEnum(modalidad),
      categoria: normalizeEnum(categoria),
    });
    res.json({ ok: true, pr });
  } catch (err) {
    responderErrorRecalculo(res, err);
  }
});

// Delete a player's rating record (removes them from leaderboard)
router.delete('/players/:playerId/rating', permisoRatingsQuery, async (req, res) => {
  try {
    const { playerId } = req.params;
    const { season: temporadaId, modalidad, categoria, deleteHistory = 'true' } = req.query;
    const competenciaId = req.competenciaRanked;
    
    const query = { playerId };

    if (competenciaId && competenciaId !== 'null') {
      query.competenciaId = competenciaId;
    } else {
      query.competenciaId = null;
    }

    const { Modelo, filtro, periodo } = await nivelEditable(temporadaId, competenciaId);
    Object.assign(query, filtro);

    if (modalidad && modalidad !== 'null' && modalidad !== '') {
      query.modalidad = normalizeEnum(modalidad);
    }
    
    if (categoria && categoria !== 'null' && categoria !== '') {
      query.categoria = normalizeEnum(categoria);
    }

    const prResult = await Modelo.deleteMany(query);
    let mpResult = { deletedCount: 0 };
    
    // El historial de un cuarto va dentro de la misma fila; las de MatchPlayer son del histórico.
    if (deleteHistory === 'true' && !periodo) {
      mpResult = await MatchPlayer.deleteMany(query);
    }

    res.json({ ok: true, deletedRating: prResult.deletedCount, deletedHistory: mpResult.deletedCount });
  } catch (err) {
    responderErrorRecalculo(res, err);
  }
});

// Dev-only: Sync all player W/L/D from their MatchPlayer history
router.post('/dev/sync-all-wins', soloAdminGlobal, async (req, res) => {
  try {
    const ratings = await PlayerRating.find({});
    let updatedCount = 0;

    for (const pr of ratings) {
      const query = { 
        playerId: pr.playerId, 
        competenciaId: pr.competenciaId, 
        temporadaId: pr.temporadaId,
        modalidad: pr.modalidad,
        categoria: pr.categoria
      };

      const history = await MatchPlayer.find(query).lean();
      let wins = 0;
      let losses = 0;
      let draws = 0;
      let matchesPlayed = 0;
      for (const h of history) {
        if (typeof h.delta !== 'number') continue;
        matchesPlayed++;
        const outcome = resolveSnapshotOutcome(h);
        if (outcome === 'win') wins++;
        if (outcome === 'loss') losses++;
        if (outcome === 'draw') draws++;
      }

      pr.matchesPlayed = matchesPlayed;
      pr.wins = wins;
      pr.losses = losses;
      pr.draws = draws;
      await pr.save();
      updatedCount++;
    }

    res.json({ ok: true, updatedCount });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Delete a specific match snapshot (MatchPlayer) and optionally recalculate
router.delete('/match-player/:id', permisoCompetencia(competenciaDesdeMatchPlayer, 'stats.edit'), async (req, res) => {
  try {
    const { id } = req.params;
    const mp = await MatchPlayer.findById(id);
    if (!mp) return res.status(404).json({ ok: false, error: 'Snapshot no encontrado' });

    const { playerId, competenciaId, temporadaId, modalidad, categoria } = mp;
    await exigirTemporadaAbierta({ temporadaId });
    await mp.deleteOne();

    // Se quita también de la temporada (cuarto) y del detalle que guarda el partido, que son del
    // mismo ámbito. Las filas con temporadaId son de los rankings viejos por temporada de torneo.
    if (!temporadaId) {
      const enTemporada = { playerId, competenciaId: competenciaId || null, 'partidos.partidoId': mp.partidoId };
      const temporada = await RatingPeriodo.findOne(enTemporada).select('periodo').lean();
      if (temporada && !periodoCerrado(temporada.periodo)) {
        await RatingPeriodo.updateOne({ _id: temporada._id }, { $pull: { partidos: { partidoId: mp.partidoId } } });
        await reconstruirRatingPeriodo({ _id: temporada._id });
      }
      const partido = await Partido.findById(mp.partidoId).select('competencia').lean();
      if (String(partido?.competencia || null) === String(competenciaId || null)) {
        await Partido.updateOne({ _id: mp.partidoId }, { $pull: { ratingDeltas: { player: playerId } } });
      }
    }

    const pr = await reconstruirRating({ playerId, competenciaId, temporadaId, modalidad, categoria });

    res.json({ ok: true, message: 'Snapshot eliminado y ranking recalibrado', pr });
  } catch (err) {
    responderErrorRecalculo(res, err);
  }
});

// Temporadas del ranking (cuartos) del global o de una competencia, de la más vieja a la más nueva:
// las que tienen partidos aplicados y la actual si ya tiene partidos cargados.
router.get('/periods', async (req, res) => {
  try {
    const competenciaId = idONull(req.query.competition);
    if (competenciaId && !mongoose.isValidObjectId(competenciaId)) {
      return res.status(400).json({ ok: false, error: 'competition inválida' });
    }
    const actual = periodoActual();
    const previas = await temporadasPrevias(competenciaId);
    const periodos = new Set(await RatingPeriodo.distinct('periodo', { competenciaId, matchesPlayed: { $gt: 0 } }));
    if (competenciaId && !periodos.has(actual)) {
      const { desde, hasta } = rangoDePeriodo(actual);
      if (await Partido.exists({ competencia: competenciaId, isRanked: true, fecha: { $gte: desde, $lt: hasta } })) periodos.add(actual);
    }
    // Qué cuartos tienen tabla para mostrar: el que recién empieza puede no tener ninguna.
    const q = { competenciaId, matchesPlayed: { $gt: 0 } };
    if (req.query.modalidad) q.modalidad = normalizeEnum(req.query.modalidad);
    if (req.query.categoria) q.categoria = normalizeEnum(req.query.categoria);
    const propios = await RatingPeriodo.distinct('periodo', await soloJugadoresExistentes(RatingPeriodo, q));
    const conTabla = new Set([...previas.keys(), ...propios]);
    const comoTemporada = (p) => {
      const temporada = temporadaDePeriodo(p);
      return previas.has(p) ? { ...temporada, nombre: `${previas.get(p).nombre} · ${temporada.nombre}` } : temporada;
    };
    const items = [...new Set([...periodos, ...previas.keys()])].sort().map((p) => ({ ...comoTemporada(p), conDatos: conTabla.has(p) }));
    res.json({ ok: true, actual: comoTemporada(actual), items });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Leaderboard
router.get('/leaderboard', async (req, res) => {
  try {
    const { competition: competenciaId, season: temporadaId, modalidad, categoria, limit = 50, minMatches = 0 } = req.query;
    const { Modelo, filtro } = await nivelDe(temporadaId, competenciaId);
    if (filtro.temporadaId && !mongoose.isValidObjectId(filtro.temporadaId)) {
      return res.status(400).json({ ok: false, error: 'season inválida: se espera AAAA-Q1 a AAAA-Q4' });
    }
    const q = {};
    
    if (competenciaId && competenciaId !== 'null' && competenciaId !== '') {
      q.competenciaId = competenciaId;
    } else {
      q.competenciaId = null;
    }
    
    Object.assign(q, filtro);
    if (modalidad) q.modalidad = normalizeEnum(modalidad);
    if (categoria) q.categoria = normalizeEnum(categoria);

    const items = await Modelo.find(await soloJugadoresExistentes(Modelo, q))
      .select('-partidos')
      .where('matchesPlayed').gte(Number(minMatches))
      .sort({ rating: -1 })
      .limit(Number(limit))
      .populate('playerId', 'nombre')
      .lean();

    const mappedItems = items.map(i => ({
      ...i,
      playerName: i.playerId?.nombre || 'Desconocido',
      playerId: i.playerId?._id || i.playerId
    }));

    res.json({ ok: true, items: mappedItems });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * GET /api/ranked/synergy
 * Mejores duplas: pares de jugadores que compartieron equipo en partidos ranked,
 * con winrate combinado. Filtra por un mínimo de partidos jugados juntos para
 * evitar que una sola coincidencia distorsione el ranking.
 */
router.get('/synergy', async (req, res) => {
  try {
    const { competition: competenciaId, season: temporadaId, modalidad, categoria, minGames = 15, limit = 10 } = req.query;
    const q = {};

    if (competenciaId && competenciaId !== 'null' && competenciaId !== '') {
      q.competenciaId = competenciaId;
    } else {
      q.competenciaId = null;
    }

    if (modalidad) q.modalidad = normalizeEnum(modalidad);
    if (categoria) q.categoria = normalizeEnum(categoria);

    const { filtro, periodo } = await nivelDe(temporadaId, competenciaId);
    if (periodo) q.partidoId = { $in: await RatingPeriodo.distinct('partidos.partidoId', { ...q, periodo }) };
    q.temporadaId = periodo ? null : filtro.temporadaId;

    const records = await MatchPlayer.find(q)
      .where('isAFK').ne(true)
      .select('partidoId playerId teamColor outcome')
      .lean();

    // Agrupar registros por partido para poder armar los equipos de cada uno
    const byMatch = new Map();
    for (const r of records) {
      const key = String(r.partidoId);
      if (!byMatch.has(key)) byMatch.set(key, []);
      byMatch.get(key).push(r);
    }

    const pairs = new Map(); // "idA_idB" -> { a, b, gamesTogether, wins, draws }
    for (const players of byMatch.values()) {
      const byColor = { rojo: [], azul: [] };
      players.forEach((p) => {
        if (p.teamColor === 'rojo' || p.teamColor === 'azul') byColor[p.teamColor].push(p);
      });

      for (const color of ['rojo', 'azul']) {
        const team = byColor[color];
        for (let i = 0; i < team.length; i++) {
          for (let j = i + 1; j < team.length; j++) {
            const idA = String(team[i].playerId);
            const idB = String(team[j].playerId);
            const [x, y] = idA < idB ? [idA, idB] : [idB, idA];
            const key = `${x}_${y}`;
            if (!pairs.has(key)) pairs.set(key, { a: x, b: y, gamesTogether: 0, wins: 0, draws: 0 });
            const entry = pairs.get(key);
            entry.gamesTogether += 1;
            // Comparten equipo y partido -> mismo resultado de equipo
            if (team[i].outcome === 'win') entry.wins += 1;
            else if (team[i].outcome === 'draw') entry.draws += 1;
          }
        }
      }
    }

    const min = Number(minGames);
    let results = Array.from(pairs.values()).filter((p) => p.gamesTogether >= min);
    results.forEach((p) => {
      p.losses = p.gamesTogether - p.wins - p.draws;
      p.winrate = p.gamesTogether ? (p.wins / p.gamesTogether) * 100 : 0;
    });
    results.sort((a, b) => b.winrate - a.winrate || b.gamesTogether - a.gamesTogether);
    results = results.slice(0, Number(limit));

    const playerIds = Array.from(new Set(results.flatMap((p) => [p.a, p.b])));
    const jugadores = await Jugador.find({ _id: { $in: playerIds } }).select('nombre foto').lean();
    const byId = new Map(jugadores.map((j) => [String(j._id), j]));

    const items = results.map((p) => ({
      playerA: { id: p.a, nombre: byId.get(p.a)?.nombre || 'Jugador', foto: byId.get(p.a)?.foto },
      playerB: { id: p.b, nombre: byId.get(p.b)?.nombre || 'Jugador', foto: byId.get(p.b)?.foto },
      gamesTogether: p.gamesTogether,
      wins: p.wins,
      draws: p.draws,
      losses: p.losses,
      winrate: Math.round(p.winrate),
    }));

    res.json({ ok: true, items });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Dev-only: Seed players quickly for local MVP testing
router.post('/dev/players/seed', soloAdminGlobal, async (req, res) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({ ok: false, error: 'No disponible en producción' });
    }

    const { names = [], count = 0 } = req.body || {};
    const creadoPor = req.user.uid;
    const toCreate = [];
    if (Array.isArray(names) && names.length) {
      for (const n of names) {
        if (typeof n === 'string' && n.trim()) {
          toCreate.push({ nombre: n.trim(), genero: 'otro', creadoPor, administradores: [] });
        }
      }
    } else if (count && Number(count) > 0) {
      for (let i = 1; i <= Number(count); i++) {
        toCreate.push({ nombre: `Jugador ${i}`, genero: 'otro', creadoPor, administradores: [] });
      }
    } else {
      return res.status(400).json({ ok: false, error: 'Proveer names[] o count' });
    }

    const created = await Jugador.insertMany(toCreate);
    const items = created.map(j => ({ _id: j._id, nombre: j.nombre }));
    res.status(201).json({ ok: true, items });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Dev-only: List recent players (lightweight)
router.get('/dev/players', async (req, res) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({ ok: false, error: 'No disponible en producción' });
    }
    const limit = Number(req.query.limit || 20);
    const items = await Jugador.find({}, 'nombre _id').sort({ createdAt: -1 }).limit(limit).lean();
    res.json({ ok: true, items });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Auto-assign players into balanced teams (by rating), capped 9 per side
router.post('/match/:id/auto-assign', permisoPartido, async (req, res) => {
  try {
    const partidoId = req.params.id;
    const { players = [], balanced = true, seed } = req.body || {};

    const partido = await Partido.findById(partidoId);
    if (!partido) return res.status(404).json({ ok: false, error: 'Partido no encontrado' });
    if (!partido.isRanked) return res.status(400).json({ ok: false, error: 'Partido no es ranked' });

    // Determine context for ratings
    const modalidad = normalizeEnum(partido.rankedMeta?.modalidad || partido.modalidad);
    const categoria = normalizeEnum(partido.rankedMeta?.categoria || partido.categoria);

    const competenciaId = await competenciaDePartido(partido);

    // Sanitize players
    const unique = Array.from(new Set((Array.isArray(players) ? players : []).filter(p => mongoose.isValidObjectId(p)).map(p => p.toString())));
    if (unique.length < 2) return res.status(400).json({ ok: false, error: 'Se requieren al menos 2 jugadores válidos' });

    // Cap to 18 total
    const pool = unique.slice(0, 18);

    // Helper: shuffle (deterministic if seed provided)
    const shuffle = (arr) => {
      const a = [...arr];
      let s = typeof seed === 'number' ? seed : Math.floor(Math.random() * 1e9);
      for (let i = a.length - 1; i > 0; i--) {
        s = (s * 9301 + 49297) % 233280; // LCG
        const j = Math.floor((s / 233280) * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };

    let rojoPlayers = [];
    let azulPlayers = [];

    if (!balanced) {
      const shuffled = shuffle(pool);
      rojoPlayers = shuffled.filter((_, idx) => idx % 2 === 0).slice(0, 9);
      azulPlayers = shuffled.filter((_, idx) => idx % 2 === 1).slice(0, 9);
    } else {
      // Load ratings and sort desc
      const rated = await Promise.all(pool.map(async (pid) => {
        const pr = await PlayerRating.findOne({ playerId: pid, competenciaId, temporadaId: null, modalidad, categoria }).lean();
        return { playerId: pid, rating: pr?.rating || 1500 };
      }));
      rated.sort((a, b) => (b.rating || 1500) - (a.rating || 1500));

      let sumR = 0, sumA = 0;
      for (const r of rated) {
        if ((rojoPlayers.length < 9) && (sumR <= sumA)) {
          rojoPlayers.push(r.playerId);
          sumR += r.rating || 1500;
        } else if (azulPlayers.length < 9) {
          azulPlayers.push(r.playerId);
          sumA += r.rating || 1500;
        } else if (rojoPlayers.length < 9) {
          rojoPlayers.push(r.playerId);
          sumR += r.rating || 1500;
        }
      }
    }

    const benched = pool.filter(id => !rojoPlayers.includes(id) && !azulPlayers.includes(id));

    // Persist assignments
    await MatchTeam.updateOne({ partidoId, color: 'rojo' }, { $set: { players: rojoPlayers } }, { upsert: true });
    await MatchTeam.updateOne({ partidoId, color: 'azul' }, { $set: { players: azulPlayers } }, { upsert: true });
    try {
      const partidoAfter = await Partido.findById(partidoId);
      await syncJugadorPartidoFromTeams(partidoAfter);
      await syncMatchPlayersFromTeams(partidoAfter);
    } catch (e) { console.error('[ranked] espejo MatchTeam -> JugadorPartido/MatchPlayer falló:', e.message); }

    // Return summary
    const avg = (arr) => arr.length ? (arr.length && arr.reduce((s, x) => s + (typeof x === 'number' ? x : 0), 0)) : 0;
    res.json({ ok: true, rojoPlayers, azulPlayers, extras: benched });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Mark an existing partido as ranked and auto-populate teams from JugadorPartido
router.post('/match/:id/mark-ranked', permisoPartido, async (req, res) => {
  try {
    const partidoId = req.params.id;
    const partido = await Partido.findById(partidoId);
    if (!partido) return res.status(404).json({ ok: false, error: 'Partido no encontrado' });

    const desactivado = await errorSiRankedDesactivado(partido.competencia);
    if (desactivado) return res.status(409).json({ ok: false, error: desactivado, codigo: 'RANKED_DESACTIVADO' });

    // Los equipos van antes que el save: si el partido ya está finalizado, el hook aplica ahí mismo.
    const { rojo: rojoPlayers, azul: azulPlayers } = await equiposDesdeConvocados(partido);
    if (partido.estado === 'finalizado' && !rojoPlayers.length && !azulPlayers.length) {
      return res.status(400).json({ ok: false, error: 'El partido no tiene jugadores convocados para rankear' });
    }

    partido.isRanked = true;
    partido.rankedMeta = partido.rankedMeta || {};
    if (!partido.rankedMeta.modalidad) partido.rankedMeta.modalidad = normalizeEnum(partido.modalidad);
    if (!partido.rankedMeta.categoria) partido.rankedMeta.categoria = normalizeEnum(partido.categoria);
    if (!partido.rankedMeta.teamColors?.local) partido.rankedMeta.teamColors = { local: 'rojo', visitante: 'azul' };
    await guardarEquipos(partido, { rojo: rojoPlayers, azul: azulPlayers });
    await partido.save();
    res.json({ ok: true, rojoPlayers, azulPlayers });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Revert ranked match stats
router.post('/match/:id/revert', permisoPartido, async (req, res) => {
  try {
    const partidoId = req.params.id;

    // Ventana de 5 minutos (DECISIONES.md): pasado ese plazo, el resultado ya no se revierte.
    const VENTANA_REVERT_MS = 5 * 60 * 1000;
    const previo = await Partido.findById(partidoId).select('rankedMeta').lean();
    const aplicadoEn = previo?.rankedMeta?.appliedAt;
    if (previo?.rankedMeta?.applied && (!aplicadoEn || Date.now() - new Date(aplicadoEn).getTime() > VENTANA_REVERT_MS)) {
      return res.status(409).json({
        error: 'La ventana para revertir el resultado (5 minutos) ya cerró',
        codigo: 'REVERT_VENTANA_CERRADA',
        detalle: { aplicadoEn: aplicadoEn ?? null, ventanaMs: VENTANA_REVERT_MS },
      });
    }

    await revertRankedResult({ partidoId });
    
    // If partido exists, unmark it as applied
    const partido = await Partido.findById(partidoId);
    if (partido) {
      partido.estado = 'en_juego'; // Allow re-editing in tools
      if (partido.rankedMeta) {
        partido.rankedMeta.applied = false;
        partido.rankedMeta.snapshot = undefined;
      }
      partido.ratingDeltas = [];
      await partido.save();
      // Ensure rosters are still synced after revert (if any players remained)
      await syncJugadorPartidoFromTeams(partido, partido.creadoPor);
      await syncMatchPlayersFromTeams(partido);
    }

    res.json({ ok: true, message: 'Ranked stats reverted' });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Borra el ranking de UN nivel: el de la temporada (cuarto) si viene; si no, el histórico de la
// competencia (sin tocar sus temporadas). Los partidos siguen figurando como aplicados, porque lo
// están en los otros niveles; desmarcarlos haría que el próximo guardado rehiciera lo borrado.
router.post('/reset-scope', permisoRatingsBody, async (req, res) => {
  try {
    const competenciaId = req.competenciaRanked;
    const { modalidad: rawMod, categoria: rawCat } = req.body;
    const { Modelo, filtro, periodo } = await nivelEditable(req.body.temporadaId, competenciaId);
    if (!competenciaId || !rawMod || !rawCat) {
      return res.status(400).json({ ok: false, error: 'Se requiere competenciaId, modalidad y categoria' });
    }
    const modalidad = normalizeEnum(rawMod);
    const categoria = normalizeEnum(rawCat);
    const query = { competenciaId, ...filtro, modalidad, categoria };

    const prResult = await Modelo.deleteMany(query);
    const mpResult = periodo ? { deletedCount: 0 } : await MatchPlayer.deleteMany(query);

    // ratingDeltas es el detalle del histórico de la competencia: se limpia sólo junto con él.
    const partidoResult = periodo || filtro.temporadaId ? { modifiedCount: 0 } : await Partido.updateMany(
      { isRanked: true, competencia: competenciaId, 'rankedMeta.modalidad': modalidad, 'rankedMeta.categoria': categoria },
      { $set: { ratingDeltas: [] } },
    );

    res.json({
      ok: true,
      message: `Ranking reseteado: ${prResult.deletedCount} jugadores y ${mpResult.deletedCount} registros de partidos.`,
      deleted: { playerRatings: prResult.deletedCount, matchPlayers: mpResult.deletedCount },
      updated: { matches: partidoResult.modifiedCount }
    });
  } catch (err) {
    responderErrorRecalculo(res, err);
  }
});

// Recalculate rankings for a specific competition/season/modality/category from MatchPlayer snapshots
router.post('/recalculate-scope', permisoRatingsBody, async (req, res) => {
  try {
    const competenciaId = req.competenciaRanked;
    const { modalidad, categoria } = req.body;
    if (!competenciaId || !modalidad || !categoria) {
      return res.status(400).json({ ok: false, error: 'Se requiere competenciaId, modalidad y categoria' });
    }
    const { filtro, periodo } = await nivelEditable(req.body.temporadaId, competenciaId);
    const query = { competenciaId, ...filtro, modalidad: normalizeEnum(modalidad), categoria: normalizeEnum(categoria) };
    if (periodo) {
      await recalcularPeriodoDeCompetencia(query);
      return res.json({ ok: true, updatedCount: await RatingPeriodo.countDocuments(query), scope: query });
    }

    // Los que tienen rating y los que tienen partidos: a quien no le queda ninguno se le borra la fila.
    const conRating = await PlayerRating.distinct('playerId', query);
    const conPartidos = await MatchPlayer.distinct('playerId', { ...query, delta: { $ne: null } });
    let updatedCount = 0;
    for (const playerId of new Set([...conRating, ...conPartidos].map(String))) {
      if (await reconstruirRating({ ...query, playerId })) updatedCount++;
    }

    res.json({ ok: true, updatedCount, scope: query });
  } catch (err) {
    responderErrorRecalculo(res, err);
  }
});

// Dev-only: Reset all rankings (Hard Reset)
router.post('/dev/reset-all', soloAdminGlobal, async (req, res) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({ ok: false, error: 'No disponible en producción' });
    }

    // 1. Delete all PlayerRating
    await PlayerRating.deleteMany({});

    // 2. Delete all MatchPlayer
    await MatchPlayer.deleteMany({});
    await RatingPeriodo.deleteMany({});

    // 3. Reset all Partidos to unranked state
    await Partido.updateMany(
      { isRanked: true },
      {
        $set: {
          isRanked: false,
          'rankedMeta.applied': false,
          'rankedMeta.snapshot': null,
          ratingDeltas: []
        }
      }
    );

    res.json({ ok: true, message: 'All rankings reset. You can now re-rank matches.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Delete multiple player ratings at once for a specific scope
router.post('/players/bulk-delete-rating', permisoRatingsBody, async (req, res) => {
  try {
    const { playerIds, modalidad, categoria } = req.body;
    const rawComp = req.competenciaRanked;
    const rawSeason = req.body.temporadaId || req.body.season;
    
    if (!Array.isArray(playerIds) || playerIds.length === 0) {
      return res.status(400).json({ ok: false, error: 'Lista de IDs de jugadores requerida' });
    }

    const { Modelo, filtro, periodo } = await nivelEditable(rawSeason, rawComp);

    // Explicitly convert IDs to ObjectIds if they are valid strings
    const validPlayerIds = playerIds
      .filter(id => mongoose.Types.ObjectId.isValid(id))
      .map(id => new mongoose.Types.ObjectId(id));

    const query = { 
      playerId: { $in: validPlayerIds },
      competenciaId: (rawComp === 'null' || !rawComp) ? null : new mongoose.Types.ObjectId(rawComp),
      ...filtro,
      modalidad: normalizeEnum(modalidad),
      categoria: normalizeEnum(categoria)
    };

    // If we're in "Global" mode (no comp ID), we MUST ensure the query actually looks for null
    if (!rawComp || rawComp === 'null') query.competenciaId = null;

    const prResult = await Modelo.deleteMany(query);
    const mpResult = periodo ? { deletedCount: 0 } : await MatchPlayer.deleteMany(query);

    res.json({ 
      ok: true, 
      deletedRating: prResult.deletedCount, 
      deletedHistory: mpResult.deletedCount,
      queryUsed: query // Para debugging si fuera necesario
    });
  } catch (err) {
    responderErrorRecalculo(res, err);
  }
});

// Clean up all player ratings with 0 matches played (ghosts)
router.post('/cleanup-ghosts', permisoRatingsBody, async (req, res) => {
  try {
    const { modalidad, categoria } = req.body;
    const rawComp = req.competenciaRanked;
    const rawSeason = req.body.temporadaId || req.body.season;

    const query = { matchesPlayed: 0 };
    
    if (rawComp && rawComp !== 'null') {
      query.competenciaId = new mongoose.Types.ObjectId(rawComp);
    } else if (rawComp === 'null' || !rawComp) {
      query.competenciaId = null;
    }

    const { Modelo, filtro } = await nivelEditable(rawSeason, rawComp);
    Object.assign(query, filtro);

    if (modalidad) query.modalidad = normalizeEnum(modalidad);
    if (categoria) query.categoria = normalizeEnum(categoria);

    const result = await Modelo.deleteMany(query);
    res.json({ ok: true, deletedCount: result.deletedCount });
  } catch (err) {
    responderErrorRecalculo(res, err);
  }
});

// Serie temporal de rating del jugador: deltas de partidos finalizados (ver informe 30).
// Limitación: no contempla reversiones de partidos; ver utils/historialRating.js.
// Query `limite` (default 100, máximo 500): devuelve los últimos N puntos de la serie.
// Costo: la consulta usa el índice multikey `ratingDeltas.player` (Partido.js); el límite
// acota la respuesta, no el número de partidos leídos (el acumulado necesita la serie completa).
router.get('/jugadores/:id/historial', async (req, res) => {
  const { id } = req.params;
  const errorId = validarIdHistorial(id);
  if (errorId) {
    return res.status(400).json({ error: 'id de jugador inválido', ...errorId });
  }
  const parametroLimite = parsearLimiteHistorial(req.query.limite);
  if (parametroLimite.codigo) {
    return res.status(400).json({ error: 'limite inválido: entero entre 1 y 500', ...parametroLimite });
  }
  try {
    const partidos = await Partido.find(
      { 'ratingDeltas.player': id },
      { fecha: 1, ratingDeltas: 1 }
    ).lean();
    const entradas = [];
    for (const p of partidos) {
      for (const d of p.ratingDeltas || []) {
        if (String(d.player) === String(id)) entradas.push({ fecha: p.fecha, delta: d.delta });
      }
    }
    const serie = acumularHistorial(entradas);
    const historial = recortarHistorial(serie, parametroLimite.limite);
    res.json({ historial, total: serie.length, limite: parametroLimite.limite });
  } catch (err) {
    // No se devuelve el mensaje interno al cliente. reportarError no existe en el backend: solo se loguea.
    console.error('[ranked] historial de jugador', id, err);
    res.status(500).json({ error: 'Error interno al obtener el historial', codigo: 'ERROR_INTERNO', detalle: null });
  }
});

export default router;
