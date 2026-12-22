import express from 'express';
import mongoose from 'mongoose';
import Partido from '../models/Partido/Partido.js';
import MatchTeam from '../models/Partido/MatchTeam.js';
import SetPartido from '../models/Partido/SetPartido.js';
import PlayerRating from '../models/Jugador/PlayerRating.js';
import Equipo from '../models/Equipo/Equipo.js';
import Jugador from '../models/Jugador/Jugador.js';
import Sede from '../models/Sede/Sede.js';
import { getOrCreatePlayerRating } from '../services/ratingService.js';
import JugadorPartido from '../models/Jugador/JugadorPartido.js';
import MatchPlayer from '../models/Partido/MatchPlayer.js';
import TimerManager from '../services/TimerManager.js';
import { recalculateGlobalRanking } from '../services/maintenanceService.js';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import { hasCompetenciaPermission } from '../services/competenciaPermissionService.js';
import {
  acumularHistorial,
  validarIdHistorial,
  parsearLimiteHistorial,
  recortarHistorial,
} from '../utils/historialRating.js';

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

const competenciaDesdeBody = (req) =>
  req.body?.competenciaId || req.body?.competition || req.query?.competenciaId || req.query?.competition || null;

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
    console.error('Error validando permisos de ranked:', error);
    return res.status(500).json({ ok: false, error: 'Error interno validando permisos' });
  }
};

const permisoPartido = permisoCompetencia(competenciaDesdePartido, 'match.resultado');
const permisoRatingsBody = permisoCompetencia(competenciaDesdeBody, 'stats.edit');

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
    console.error('Error in recalculate-global:', err);
    res.status(500).json({ error: err.message });
  }
});

function ensureArray(arr) { return Array.isArray(arr) ? arr : []; }

function normalizeEnum(val) {
  if (!val) return val;
  const s = val.toLowerCase().trim();
  if (s === 'foam') return 'Foam';
  if (s === 'cloth') return 'Cloth';
  if (s === 'masculino') return 'Masculino';
  if (s === 'femenino') return 'Femenino';
  if (s === 'mixto') return 'Mixto';
  if (s === 'libre') return 'Libre';
  return val;
}

function resolveSnapshotOutcome(snapshot) {
  if (snapshot?.outcome === 'win' || snapshot?.outcome === 'loss' || snapshot?.outcome === 'draw') {
    return snapshot.outcome;
  }
  if (snapshot?.isAFK === true) return 'loss';
  if (snapshot?.win === true) return 'win';
  if (snapshot?.win === false) return 'loss';
  if (typeof snapshot?.delta === 'number') {
    if (snapshot.delta > 0) return 'win';
    if (snapshot.delta < 0) return 'loss';
    return 'draw';
  }
  return 'loss';
}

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
  if (!partido) return;
  const partidoId = (partido._id || partido).toString();
  const teams = await MatchTeam.find({ partidoId }).lean();
  if (!teams || !teams.length) return;

  const modalidad = normalizeEnum(partido.rankedMeta?.modalidad || partido.modalidad);
  const categoria = normalizeEnum(partido.rankedMeta?.categoria || partido.categoria);
  const competenciaId = partido.competencia?._id || partido.competencia || null;
  const temporadaId = partido.rankedMeta?.temporadaId || partido.temporada?._id || partido.temporada || null;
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

  await MatchPlayer.deleteMany({ partidoId, playerId: { $nin: currentPlayers } });

  if (ops.length) {
    try {
      await MatchPlayer.bulkWrite(ops, { ordered: false });
    } catch (e) {
      console.error('[syncMatchPlayersFromTeams] bulkWrite error', e);
    }
  }
}

// Create ranked match with team assignments (cap 9 per side)
router.post('/match', permisoCompetencia(competenciaDesdeBody, 'match.resultado'), async (req, res) => {
  try {
    const { competenciaId, temporadaId, modalidad: rawMod, categoria: rawCat, fecha, equipoLocal, equipoVisitante, creadoPor = 'ranked-mvp', rojoPlayers = [], azulPlayers = [], meta = {}, sede, cancha } = req.body;
    const rojo = ensureArray(rojoPlayers);
    const azul = ensureArray(azulPlayers);
    const modalidad = normalizeEnum(rawMod);
    const categoria = normalizeEnum(rawCat);

    if (rojo.length > 9 || azul.length > 9) {
      return res.status(400).json({ ok: false, error: 'Máximo 9 jugadores por equipo' });
    }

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
      localId = await ensureEquipo('Ranked Rojo');
    }
    if (!visitanteId || !mongoose.isValidObjectId(visitanteId)) {
      visitanteId = await ensureEquipo('Ranked Azul');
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
      rankedMeta: { modalidad, categoria, teamColors: { local: 'rojo', visitante: 'azul' }, temporadaId, ...meta }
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

    const partido = await Partido.findByIdAndUpdate(partidoId, { $set: update }, { new: true });
    if (!partido) return res.status(404).json({ ok: false, error: 'Partido no encontrado' });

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

// Finalize and apply rating (with playoff tie restriction)
router.post('/match/:id/finalize', permisoPartido, async (req, res) => {
  try {
    const partidoId = req.params.id;
    const partido = await Partido.findById(partidoId);
    if (!partido) return res.status(404).json({ ok: false, error: 'Partido no encontrado' });
    if (!partido.isRanked) return res.status(400).json({ ok: false, error: 'Partido no es ranked' });
    
    // Al finalizar o corregir, SIEMPRE intentamos revertir cualquier rastro previo para evitar duplicados
    // Incluso si applied es false, por seguridad si el estado es 'finalizado' previo.
    if (partido?.rankedMeta?.applied || partido.estado === 'finalizado') {
      const { revertRankedResult } = await import('../services/ratingService.js');
      await revertRankedResult({ partidoId });
      
      // Limpiamos los campos antes de volver a aplicar
      if (!partido.rankedMeta) partido.rankedMeta = {};
      partido.rankedMeta.applied = false;
      partido.rankedMeta.snapshot = null;
      partido.ratingDeltas = [];
    }

    // El marcador final NO se toma del cliente: se recalcula siempre desde los
    // sets guardados (ver recalcularMarcador más abajo), para que la regla de
    // puntos por modalidad (Cloth 2/1-1, Foam 1) sea siempre la que aplica el backend.
    const { sets, afkPlayers = [], creadoPor = 'ranked-mvp', startTime, rojoPlayers, azulPlayers } = req.body || {};

    partido.rankedMeta = partido.rankedMeta || {};

    if (startTime) {
      partido.rankedMeta.startTime = new Date(startTime);
    }
    partido.rankedMeta.endTime = new Date();

    // Optional: if teams are sent on finalize, persist them here to avoid missing rosters
    if (Array.isArray(rojoPlayers) || Array.isArray(azulPlayers)) {
      const rojo = ensureArray(rojoPlayers).filter(id => mongoose.isValidObjectId(id));
      const azul = ensureArray(azulPlayers).filter(id => mongoose.isValidObjectId(id));
      await MatchTeam.updateOne({ partidoId, color: 'rojo' }, { $set: { players: rojo } }, { upsert: true });
      await MatchTeam.updateOne({ partidoId, color: 'azul' }, { $set: { players: azul } }, { upsert: true });
      try {
        await syncJugadorPartidoFromTeams(partido, partido.creadoPor);
        await syncMatchPlayersFromTeams(partido);
      } catch (e) { console.error('[ranked] espejo MatchTeam -> JugadorPartido/MatchPlayer falló:', e.message); }
    }

    // Save AFK players if provided
    if (Array.isArray(afkPlayers)) {
      partido.rankedMeta.afkPlayers = afkPlayers;
    }

    // Save sets if provided
    if (Array.isArray(sets) && sets.length > 0) {
      await SetPartido.deleteMany({ partido: partidoId });
      
      const suddenDeathLimit = partido.rankedMeta?.suddenDeathLimit || 180;

      const setDocs = sets.map((s, idx) => {
        const prevSetTime = idx > 0 ? sets[idx - 1].time : 0;
        const durationMs = s.time - prevSetTime;
        const durationSec = Math.round(durationMs / 1000);
        return {
          partido: partidoId,
          numeroSet: idx + 1,
          ganadorSet: s.winner,
          estadoSet: 'finalizado',
          duracionReal: durationSec,
          suddenDeathMode: durationSec > suddenDeathLimit,
          meta: { matchRelativeTime: s.time },
          creadoPor
        };
      });
      await SetPartido.insertMany(setDocs);
    }

    // El marcador es siempre el que resulta de los sets guardados, no el que
    // haya calculado el cliente.
    partido.marcadorModificadoManualmente = false;
    await partido.recalcularMarcador();

    // Check playoff tie restriction
    if (partido.fase) {
      const Fase = mongoose.model('Fase');
      const faseDoc = await Fase.findById(partido.fase).lean();
      if (faseDoc?.tipo === 'playoff' && partido.marcadorLocal === partido.marcadorVisitante) {
        return res.status(400).json({ ok: false, error: 'Empates no permitidos en playoff' });
      }
    }

    // Ensure teams exist before finalizing (avoid silent zero-player rankings)
    let teams = await MatchTeam.find({ partidoId }).lean();
    let totalPlayers = (teams || []).reduce((sum, t) => sum + (Array.isArray(t.players) ? t.players.length : 0), 0);

    // Fallback: try to rebuild rosters from JugadorPartido if teams are missing
    if (totalPlayers === 0) {
      const jps = await JugadorPartido.find({ partido: partidoId, estado: 'aceptado', rol: 'jugador' }).lean();
      const localId = partido.equipoLocal?.toString();
      const visitId = partido.equipoVisitante?.toString();
      const rojoPlayers = jps.filter(jp => jp.equipo?.toString() === localId).map(jp => jp.jugador?.toString()).filter(Boolean).slice(0, 9);
      const azulPlayers = jps.filter(jp => jp.equipo?.toString() === visitId).map(jp => jp.jugador?.toString()).filter(Boolean).slice(0, 9);

      if (rojoPlayers.length || azulPlayers.length) {
        await MatchTeam.updateOne({ partidoId, color: 'rojo' }, { $set: { players: rojoPlayers } }, { upsert: true });
        await MatchTeam.updateOne({ partidoId, color: 'azul' }, { $set: { players: azulPlayers } }, { upsert: true });
        try {
          await syncJugadorPartidoFromTeams(partido, partido.creadoPor);
          await syncMatchPlayersFromTeams(partido);
        } catch (e) { console.error('[ranked] espejo MatchTeam -> JugadorPartido/MatchPlayer falló:', e.message); }
        teams = await MatchTeam.find({ partidoId }).lean();
        totalPlayers = (teams || []).reduce((sum, t) => sum + (Array.isArray(t.players) ? t.players.length : 0), 0);
      }
    }

    if (totalPlayers === 0) {
      return res.status(400).json({ ok: false, error: 'No hay jugadores asignados. Guardá equipos antes de finalizar.' });
    }

    // Mark as finalizado if not already (optional)
    partido.estado = 'finalizado';
    await partido.save();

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
    
    const query = { playerId };
    
    if (competenciaId && competenciaId !== 'null') {
      query.competenciaId = competenciaId;
    } else {
      query.competenciaId = null;
    }

    if (temporadaId && temporadaId !== 'null' && temporadaId !== 'global') {
      query.temporadaId = temporadaId;
    } else {
      query.temporadaId = null;
    }

    if (modalidad && modalidad !== 'null' && modalidad !== '') {
      query.modalidad = normalizeEnum(modalidad);
    }
    
    if (categoria && categoria !== 'null' && categoria !== '') {
      query.categoria = normalizeEnum(categoria);
    }

    const rating = await PlayerRating.findOne(query).populate('playerId', 'nombre').lean();
    
    // History logic: 
    // We must be specific about the temporadaId to avoid duplicate records per match 
    // (since we save at Master, Competition Global, and Season levels).
    const historyQuery = { 
      playerId, 
      competenciaId: (competenciaId === 'null' || !competenciaId) ? null : competenciaId,
      temporadaId: (temporadaId === 'null' || !temporadaId || temporadaId === 'global') ? null : temporadaId
    };

    if (modalidad && modalidad !== 'null') historyQuery.modalidad = normalizeEnum(modalidad);
    if (categoria && categoria !== 'null') historyQuery.categoria = normalizeEnum(categoria);

    const history = await MatchPlayer.find(historyQuery).populate('partidoId').sort({ createdAt: -1 }).lean();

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

    if (!temporadaId || temporadaId === 'null' || temporadaId === 'global') {
      q.temporadaId = null;
    } else {
      q.temporadaId = temporadaId;
    }
    if (modalidad) q.modalidad = normalizeEnum(modalidad);
    if (categoria) q.categoria = normalizeEnum(categoria);

    // Get the player's rating first
    const playerRating = await PlayerRating.findOne({ ...q, playerId })
      .populate('playerId', 'nombre foto')
      .lean();
    if (!playerRating) {
      return res.json({ ok: true, rank: null, context: [] });
    }

    // Get the rank (count how many have higher rating)
    const rank = await PlayerRating.countDocuments({
      ...q,
      rating: { $gt: playerRating.rating }
    }) + 1;

    // Get 3 above and 3 below using stable sort (rating DESC, _id ASC)
    // To get above: (rating > current) OR (rating == current AND _id < current)
    const above = await PlayerRating.find({
      ...q,
      $or: [
        { rating: { $gt: playerRating.rating } },
        { rating: playerRating.rating, _id: { $lt: playerRating._id } }
      ]
    })
    .sort({ rating: 1, _id: -1 }) // Closest first
    .limit(3)
    .populate('playerId', 'nombre foto')
    .lean();

    // To get below: (rating < current) OR (rating == current AND _id > current)
    const below = await PlayerRating.find({
      ...q,
      $or: [
        { rating: { $lt: playerRating.rating } },
        { rating: playerRating.rating, _id: { $gt: playerRating._id } }
      ]
    })
    .sort({ rating: -1, _id: 1 }) // Closest first
    .limit(3)
    .populate('playerId', 'nombre foto')
    .lean();

    // Combine all to calculate individual ranks
    const allContext = [...above, playerRating, ...below];
    
    // Function to get rank for a specific rating
    const getRankForRating = async (r) => {
      return await PlayerRating.countDocuments({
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
    const { playerId } = req.params;
    const { competition: competenciaId, season: temporadaId, modalidad, categoria } = req.body;
    
    const query = { playerId };

    if (competenciaId && competenciaId !== 'null') {
      query.competenciaId = competenciaId;
    } else {
      query.competenciaId = null;
    }

    if (temporadaId && temporadaId !== 'null' && temporadaId !== 'global') {
      query.temporadaId = temporadaId;
    } else {
      query.temporadaId = null;
    }

    if (modalidad && modalidad !== 'null' && modalidad !== '') {
      query.modalidad = normalizeEnum(modalidad);
    }
    
    if (categoria && categoria !== 'null' && categoria !== '') {
      query.categoria = normalizeEnum(categoria);
    }

    const history = await MatchPlayer.find(query).sort({ createdAt: 1 }).lean();
    
    let currentRating = 1500;
    let matchesCount = 0;
    let winsCount = 0;
    let lossesCount = 0;
    let drawsCount = 0;
    let lastDelta = 0;

    for (const match of history) {
      if (typeof match.delta === 'number') {
        currentRating += match.delta;
        matchesCount++;
        const outcome = resolveSnapshotOutcome(match);
        if (outcome === 'win') winsCount++;
        if (outcome === 'loss') lossesCount++;
        if (outcome === 'draw') drawsCount++;
        lastDelta = match.delta;
      }
    }

    const pr = await PlayerRating.findOneAndUpdate(
      query,
      {
        $set: {
          rating: currentRating,
          matchesPlayed: matchesCount,
          wins: winsCount,
          losses: lossesCount,
          draws: drawsCount,
          lastDelta,
          updatedAt: new Date()
        }
      },
      { upsert: true, new: true }
    );

    res.json({ ok: true, pr });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Delete a player's rating record (removes them from leaderboard)
router.delete('/players/:playerId/rating', permisoRatingsBody, async (req, res) => {
  try {
    const { playerId } = req.params;
    const { competition: competenciaId, season: temporadaId, modalidad, categoria, deleteHistory = 'true' } = req.query;
    
    const query = { playerId };

    if (competenciaId && competenciaId !== 'null') {
      query.competenciaId = competenciaId;
    } else {
      query.competenciaId = null;
    }

    if (temporadaId && temporadaId !== 'null' && temporadaId !== 'global') {
      query.temporadaId = temporadaId;
    } else {
      query.temporadaId = null;
    }

    if (modalidad && modalidad !== 'null' && modalidad !== '') {
      query.modalidad = normalizeEnum(modalidad);
    }
    
    if (categoria && categoria !== 'null' && categoria !== '') {
      query.categoria = normalizeEnum(categoria);
    }

    const prResult = await PlayerRating.deleteOne(query);
    let mpResult = { deletedCount: 0 };
    
    if (deleteHistory === 'true') {
      mpResult = await MatchPlayer.deleteMany(query);
    }

    res.json({ ok: true, deletedRating: prResult.deletedCount, deletedHistory: mpResult.deletedCount });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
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
    await mp.deleteOne();

    // Trigger recalculate for this player in this specific context
    const history = await MatchPlayer.find({ playerId, competenciaId, temporadaId, modalidad, categoria }).sort({ createdAt: 1 }).lean();
    
    let currentRating = 1500;
    let matchesCount = 0;
    let winsCount = 0;
    let lossesCount = 0;
    let drawsCount = 0;
    let lastDelta = 0;

    for (const match of history) {
      if (typeof match.delta === 'number') {
        currentRating += match.delta;
        matchesCount++;
        const outcome = resolveSnapshotOutcome(match);
        if (outcome === 'win') winsCount++;
        if (outcome === 'loss') lossesCount++;
        if (outcome === 'draw') drawsCount++;
        lastDelta = match.delta;
      }
    }

    const pr = await PlayerRating.findOneAndUpdate(
      { playerId, competenciaId, temporadaId, modalidad, categoria },
      {
        $set: {
          rating: currentRating,
          matchesPlayed: matchesCount,
          wins: winsCount,
          losses: lossesCount,
          draws: drawsCount,
          lastDelta,
          updatedAt: new Date()
        }
      },
      { upsert: true, new: true }
    );

    res.json({ ok: true, message: 'Snapshot eliminado y ranking recalibrado', pr });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Leaderboard
router.get('/leaderboard', async (req, res) => {
  try {
    const { competition: competenciaId, season: temporadaId, modalidad, categoria, limit = 50, minMatches = 0 } = req.query;
    const q = {};
    
    if (competenciaId && competenciaId !== 'null' && competenciaId !== '') {
      q.competenciaId = competenciaId;
    } else {
      q.competenciaId = null;
    }
    
    // Default to Global (temporadaId: null) if season is not specified or explicit 'global'
    if (!temporadaId || temporadaId === 'null' || temporadaId === 'global') {
      q.temporadaId = null;
    } else {
      q.temporadaId = temporadaId;
    }
    
    if (modalidad) q.modalidad = normalizeEnum(modalidad);
    if (categoria) q.categoria = normalizeEnum(categoria);

    const items = await PlayerRating.find(q)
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

    if (!temporadaId || temporadaId === 'null' || temporadaId === 'global') {
      q.temporadaId = null;
    } else {
      q.temporadaId = temporadaId;
    }

    if (modalidad) q.modalidad = normalizeEnum(modalidad);
    if (categoria) q.categoria = normalizeEnum(categoria);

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

    const { names = [], count = 0, creadoPor = 'ranked-mvp' } = req.body || {};
    const toCreate = [];
    if (Array.isArray(names) && names.length) {
      for (const n of names) {
        if (typeof n === 'string' && n.trim()) {
          toCreate.push({ nombre: n.trim(), fechaNacimiento: new Date('2000-01-01'), genero: 'otro', creadoPor, administradores: [] });
        }
      }
    } else if (count && Number(count) > 0) {
      for (let i = 1; i <= Number(count); i++) {
        toCreate.push({ nombre: `Jugador ${i}`, fechaNacimiento: new Date('2000-01-01'), genero: 'otro', creadoPor, administradores: [] });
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

    // Optional temporada from fase
    let temporadaId = undefined;
    if (partido.fase) {
      const Fase = mongoose.model('Fase');
      const faseDoc = await Fase.findById(partido.fase).populate('temporada');
      temporadaId = faseDoc?.temporada?._id;
    }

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
        const pr = await getOrCreatePlayerRating({ playerId: pid, competenciaId: partido.competencia, temporadaId, modalidad, categoria });
        return { playerId: pid, rating: pr.rating || 1500 };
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

    // Set ranked flags and defaults
    partido.isRanked = true;
    partido.rankedMeta = partido.rankedMeta || {};
    if (!partido.rankedMeta.modalidad) partido.rankedMeta.modalidad = normalizeEnum(partido.modalidad);
    if (!partido.rankedMeta.categoria) partido.rankedMeta.categoria = normalizeEnum(partido.categoria);
    partido.rankedMeta.teamColors = partido.rankedMeta.teamColors || { local: 'rojo', visitante: 'azul' };
    await partido.save();

    // Load JugadorPartido and split by equipoLocal/Visitante
    const jps = await JugadorPartido.find({ partido: partido._id, estado: 'aceptado', rol: 'jugador' }).lean();
    const localId = partido.equipoLocal?.toString();
    const visitId = partido.equipoVisitante?.toString();
    const rojoPlayers = jps.filter(jp => jp.equipo?.toString() === localId).map(jp => jp.jugador?.toString()).filter(Boolean).slice(0, 9);
    const azulPlayers = jps.filter(jp => jp.equipo?.toString() === visitId).map(jp => jp.jugador?.toString()).filter(Boolean).slice(0, 9);

    await MatchTeam.updateOne({ partidoId, color: 'rojo' }, { $set: { players: rojoPlayers } }, { upsert: true });
    await MatchTeam.updateOne({ partidoId, color: 'azul' }, { $set: { players: azulPlayers } }, { upsert: true });
    try {
      await syncJugadorPartidoFromTeams(partido);
      await syncMatchPlayersFromTeams(partido);
    } catch (e) { console.error('[ranked] espejo MatchTeam -> JugadorPartido/MatchPlayer falló:', e.message); }
    res.json({ ok: true, rojoPlayers, azulPlayers });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Revert ranked match stats
router.post('/match/:id/revert', permisoPartido, async (req, res) => {
  try {
    const partidoId = req.params.id;
    const { revertRankedResult } = await import('../services/ratingService.js');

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
        partido.rankedMeta.snapshot = null;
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

// Reset rankings for a specific competition/season/modality/category
router.post('/reset-scope', permisoRatingsBody, async (req, res) => {
  try {
    const { competenciaId, temporadaId, modalidad, categoria } = req.body;
    
    // Optional: check if user is admin of the organization or system admin
    // For now, at least require authentication to prevent public access.
    
    if (!competenciaId || !modalidad || !categoria) {
      return res.status(400).json({ ok: false, error: 'Se requiere competenciaId, modalidad y categoria' });
    }

    const query = {
      competenciaId,
      modalidad: normalizeEnum(modalidad),
      categoria: normalizeEnum(categoria)
    };
    
    // Add temporadaId to query if provided
    if (temporadaId) {
      query.temporadaId = temporadaId;
    }

    // 1. Delete PlayerRating for this scope
    const prResult = await PlayerRating.deleteMany(query);

    // 2. Delete MatchPlayer for this scope
    const mpResult = await MatchPlayer.deleteMany(query);

    // 3. Reset Partidos in this scope to unranked state
    const partidoQuery = {
      isRanked: true,
      competencia: competenciaId,
      'rankedMeta.modalidad': normalizeEnum(modalidad),
      'rankedMeta.categoria': normalizeEnum(categoria)
    };
    if (temporadaId) {
      partidoQuery.temporada = temporadaId;
    }

    const partidoResult = await Partido.updateMany(
      partidoQuery,
      {
        $set: {
          'rankedMeta.applied': false,
          'rankedMeta.snapshot': null,
          ratingDeltas: []
        }
      }
    );

    res.json({ 
      ok: true, 
      message: `Rankings reset for scope: ${prResult.deletedCount} PlayerRatings, ${mpResult.deletedCount} MatchPlayers, ${partidoResult.modifiedCount} matches unmarked.`,
      deleted: { playerRatings: prResult.deletedCount, matchPlayers: mpResult.deletedCount },
      updated: { matches: partidoResult.modifiedCount }
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Recalculate rankings for a specific competition/season/modality/category from MatchPlayer snapshots
router.post('/recalculate-scope', permisoRatingsBody, async (req, res) => {
  try {
    const { competenciaId, temporadaId, modalidad, categoria } = req.body;

    if (!competenciaId || !modalidad || !categoria) {
      return res.status(400).json({ ok: false, error: 'Se requiere competenciaId, modalidad y categoria' });
    }

    const query = {
      competenciaId,
      modalidad: normalizeEnum(modalidad),
      categoria: normalizeEnum(categoria)
    };
    if (temporadaId) query.temporadaId = temporadaId;
    else query.temporadaId = null;

    // Reset PlayerRating for this scope, then rebuild from MatchPlayer history
    await PlayerRating.deleteMany(query);

    const playerIds = await MatchPlayer.distinct('playerId', query);
    let updatedCount = 0;

    for (const playerId of playerIds) {
      const history = await MatchPlayer.find({ ...query, playerId })
        .sort({ createdAt: 1 })
        .lean();

      let currentRating = 1500;
      let matchesCount = 0;
      let winsCount = 0;
      let lossesCount = 0;
      let drawsCount = 0;
      let lastDelta = 0;

      for (const match of history) {
        if (typeof match.delta === 'number') {
          currentRating += match.delta;
          matchesCount++;
          const outcome = resolveSnapshotOutcome(match);
          if (outcome === 'win') winsCount++;
          if (outcome === 'loss') lossesCount++;
          if (outcome === 'draw') drawsCount++;
          lastDelta = match.delta;
        }
      }

      await PlayerRating.findOneAndUpdate(
        { ...query, playerId },
        {
          $set: {
            rating: currentRating,
            matchesPlayed: matchesCount,
            wins: winsCount,
            losses: lossesCount,
            draws: drawsCount,
            lastDelta,
            updatedAt: new Date()
          }
        },
        { upsert: true, new: true }
      );
      updatedCount++;
    }

    res.json({ ok: true, updatedCount, scope: query });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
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
    const rawComp = req.body.competenciaId || req.body.competition;
    const rawSeason = req.body.temporadaId || req.body.season;
    
    if (!Array.isArray(playerIds) || playerIds.length === 0) {
      return res.status(400).json({ ok: false, error: 'Lista de IDs de jugadores requerida' });
    }

    // Explicitly convert IDs to ObjectIds if they are valid strings
    const validPlayerIds = playerIds
      .filter(id => mongoose.Types.ObjectId.isValid(id))
      .map(id => new mongoose.Types.ObjectId(id));

    const query = { 
      playerId: { $in: validPlayerIds },
      competenciaId: (rawComp === 'null' || !rawComp) ? null : new mongoose.Types.ObjectId(rawComp),
      temporadaId: (rawSeason === 'null' || !rawSeason) ? null : new mongoose.Types.ObjectId(rawSeason),
      modalidad: normalizeEnum(modalidad),
      categoria: normalizeEnum(categoria)
    };

    // If we're in "Global" mode (no comp ID), we MUST ensure the query actually looks for null
    if (!rawComp || rawComp === 'null') query.competenciaId = null;
    if (!rawSeason || rawSeason === 'null') query.temporadaId = null;

    const prResult = await PlayerRating.deleteMany(query);
    const mpResult = await MatchPlayer.deleteMany(query);

    res.json({ 
      ok: true, 
      deletedRating: prResult.deletedCount, 
      deletedHistory: mpResult.deletedCount,
      queryUsed: query // Para debugging si fuera necesario
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Clean up all player ratings with 0 matches played (ghosts)
router.post('/cleanup-ghosts', permisoRatingsBody, async (req, res) => {
  try {
    const { modalidad, categoria } = req.body;
    const rawComp = req.body.competenciaId || req.body.competition;
    const rawSeason = req.body.temporadaId || req.body.season;

    const query = { matchesPlayed: 0 };
    
    if (rawComp && rawComp !== 'null') {
      query.competenciaId = new mongoose.Types.ObjectId(rawComp);
    } else if (rawComp === 'null' || !rawComp) {
      query.competenciaId = null;
    }

    if (rawSeason && rawSeason !== 'null' && rawSeason !== 'global') {
      query.temporadaId = new mongoose.Types.ObjectId(rawSeason);
    } else {
      query.temporadaId = null;
    }

    if (modalidad) query.modalidad = normalizeEnum(modalidad);
    if (categoria) query.categoria = normalizeEnum(categoria);

    const result = await PlayerRating.deleteMany(query);
    res.json({ ok: true, deletedCount: result.deletedCount });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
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
