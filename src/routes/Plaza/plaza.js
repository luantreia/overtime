import express from 'express';
import Lobby from '../../models/Plaza/Lobby.js';
import KarmaLog from '../../models/Plaza/KarmaLog.js';
import Jugador from '../../models/Jugador/Jugador.js';
import PlayerRating from '../../models/Jugador/PlayerRating.js';
import Partido from '../../models/Partido/Partido.js';
import MatchTeam from '../../models/Partido/MatchTeam.js';
import { revertRankedResult } from '../../services/ratingService.js';
import verificarToken from '../../middleware/authMiddleware.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';

const router = express.Router();

/**
 * @swagger
 * tags:
 *   name: Plaza
 *   description: Lobbies y partidos callejeros (La Plaza)
 */

/**
 * @swagger
 * /api/plaza/lobbies:
 *   get:
 *     summary: Obtiene los lobbies activos
 *     tags: [Plaza]
 */
router.get('/lobbies', async (req, res) => {
  try {
    const { all } = req.query;
    
    // Cleanup automático (Limbo): Eliminar los que debían jugarse hace más de 24hs y no se terminaron/cancelaron.
    // Se mira la fecha del partido, no la de creación: si no, uno armado para el sábado se borraba antes de jugarse.
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await Lobby.deleteMany({
      scheduledDate: { $lt: yesterday },
      status: { $nin: ['finished', 'cancelled'] }
    });

    const filter = all === 'true' ? {} : { status: { $in: ['open', 'full', 'playing'] } };
    
    const lobbies = await Lobby.find(filter)
      .populate('players.player', 'nombre tag alias foto')
      .sort({ scheduledDate: -1 });
    res.json(lobbies);
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener lobbies', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies:
 *   post:
 *     summary: Crea un nuevo lobby
 *     tags: [Plaza]
 */
router.post('/lobbies', verificarToken, async (req, res) => {
  try {
    const { title, description, modalidad, categoria, location, scheduledDate, maxPlayers, requireOfficial, genderPolicy } = req.body;
    
    // Buscar si el host tiene perfil de jugador para auto-unirse
    const jugador = await Jugador.findOne({ userId: req.user.uid });

    if (!jugador) {
      return res.status(403).json({ message: 'Debes tener un perfil de jugador vinculado para crear lobbies en La Plaza.' });
    }

    const lobby = new Lobby({
      host: req.user.uid,
      title,
      description,
      modalidad,
      categoria,
      location,
      scheduledDate: new Date(scheduledDate),
      maxPlayers: maxPlayers || 12,
      requireOfficial,
      genderPolicy,
      players: [{
        player: jugador._id,
        userUid: req.user.uid,
        team: 'none',
        joinedAt: new Date(),
        confirmed: false
      }]
    });

    await lobby.save();
    res.status(201).json(lobby);
  } catch (error) {
    res.status(400).json({ message: 'Error al crear lobby', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}:
 *   get:
 *     summary: Obtiene el detalle de un lobby
 *     tags: [Plaza]
 */
router.get('/lobbies/:id', validarObjectId, async (req, res) => {
  try {
    const lobby = await Lobby.findById(req.params.id)
      .populate('players.player', 'nombre tag alias foto')
      .populate('officials.player', 'nombre tag alias foto')
      .lean();
    
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    // --- ENRIQUECER CON ELO Y KARMA ---
    
    // 1. Obtener IDs de todos los involucrados (Host, Jugadores, Oficiales)
    const hostPlayer = await Jugador.findOne({ userId: lobby.host });
    const participantPlayerIds = [
      ...(hostPlayer ? [hostPlayer._id] : []),
      ...lobby.players.map(p => p.player._id),
      ...lobby.officials.map(o => o.player._id)
    ];

    // 2. Obtener Ratings (ELO Global)
    const ratings = await PlayerRating.find({
      playerId: { $in: participantPlayerIds },
      competenciaId: null,
      modalidad: lobby.modalidad
    }).lean();

    const ratingMap = ratings.reduce((acc, curr) => {
      acc[curr.playerId.toString()] = curr.rating;
      return acc;
    }, {});

    // 3. Obtener Karma
    const karmaStats = await KarmaLog.aggregate([
      { $match: { targetPlayer: { $in: participantPlayerIds } } },
      { $group: { _id: '$targetPlayer', totalKarma: { $sum: '$points' } } }
    ]);

    const karmaMap = karmaStats.reduce((acc, curr) => {
      acc[curr._id.toString()] = curr.totalKarma;
      return acc;
    }, {});

    // 4. Inyectar datos en el objeto de respuesta
    if (hostPlayer) {
      lobby.hostInfo = {
        nombre: hostPlayer.nombre || hostPlayer.alias,
        elo: ratingMap[hostPlayer._id.toString()] || 1500,
        karma: karmaMap[hostPlayer._id.toString()] || 0
      };
    }

    lobby.players = lobby.players.map(p => ({
      ...p,
      player: {
        ...p.player,
        elo: ratingMap[p.player._id.toString()] || 1500,
        karma: karmaMap[p.player._id.toString()] || 0
      }
    }));

    lobby.officials = lobby.officials.map(o => ({
      ...o,
      player: {
        ...o.player,
        elo: ratingMap[o.player._id.toString()] || 1500,
        karma: karmaMap[o.player._id.toString()] || 0
      }
    }));

    // 5. Calcular ELO Promedio de los que están anotados (excluyendo al que está consultando si no está unido?) 
    // No, simplemente el promedio de todos los jugadores en la lista.
    const joinedElo = lobby.players.map(p => p.player.elo);
    lobby.averageElo = joinedElo.length > 0 
      ? Math.round(joinedElo.reduce((a, b) => a + b, 0) / joinedElo.length) 
      : 1500;

    res.json(lobby);
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener lobby', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}/officials/{uid}:
 *   delete:
 *     summary: (Host) Expulsa a un oficial del lobby
 *     tags: [Plaza]
 */
router.delete('/lobbies/:id/officials/:uid', verificarToken, validarObjectId, async (req, res) => {
  try {
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    // Solo el host puede expulsar a un oficial antes de que empiece el partido
    if (lobby.host !== req.user.uid) {
      return res.status(403).json({ message: 'Solo el Host puede expulsar oficiales' });
    }

    if (lobby.status === 'playing' || lobby.status === 'finished') {
      return res.status(400).json({ message: 'No se puede expulsar autoridades una vez iniciado el partido' });
    }

    lobby.officials = lobby.officials.filter(o => o.userUid !== req.params.uid);
    await lobby.save();

    res.json({ message: 'Oficial expulsado correctamente', lobby });
  } catch (error) {
    res.status(500).json({ message: 'Error al expulsar oficial', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}/players/{uid}:
 *   delete:
 *     summary: (Host) Expulsa a un jugador del lobby
 *     tags: [Plaza]
 */
router.delete('/lobbies/:id/players/:uid', verificarToken, validarObjectId, async (req, res) => {
  try {
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    if (lobby.host !== req.user.uid) {
      return res.status(403).json({ message: 'Solo el Host puede expulsar jugadores' });
    }

    if (lobby.status !== 'open' && lobby.status !== 'full') {
      return res.status(400).json({ message: 'No se puede expulsar jugadores una vez iniciado el partido' });
    }

    lobby.players = lobby.players.filter(p => p.userUid !== req.params.uid);
    await lobby.save();

    res.json({ message: 'Jugador expulsado correctamente', lobby });
  } catch (error) {
    res.status(500).json({ message: 'Error al expulsar jugador', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}/join:
 *   post:
 *     summary: Unirse a un bloque como Jugador
 *     tags: [Plaza]
 */
router.post('/lobbies/:id/join', verificarToken, validarObjectId, async (req, res) => {
  try {
    const { team = 'none' } = req.body;
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });
    
    if (lobby.status !== 'open' && lobby.status !== 'full') {
      return res.status(400).json({ message: 'Este lobby ya no acepta nuevos jugadores' });
    }

    // Buscar el perfil de jugador del usuario
    const jugador = await Jugador.findOne({ userId: req.user.uid });
    if (!jugador) {
      return res.status(400).json({ message: 'Aún no tienes un perfil de jugador vinculado. Ve a tu perfil para reclamar uno.' });
    }

    // Verificar si ya está unido
    const yaUnido = lobby.players.some(p => p.player.toString() === jugador._id.toString());
    if (yaUnido) {
      return res.status(400).json({ message: 'Ya estás en este lobby' });
    }

    // Validar cupos por equipo (Max 9 por bando: 6 en cancha + 3 shaggers/reservas)
    if (team !== 'none') {
      const countInTeam = lobby.players.filter(p => p.team === team).length;
      if (countInTeam >= 9) {
        return res.status(400).json({ message: `El equipo ${team} ya tiene sus 9 cupos (jugadores y shaggers) llenos.` });
      }
    }

    // Validar cupo total (Max 18)
    if (lobby.players.length >= 18) {
      return res.status(400).json({ message: 'El lobby ya tiene el máximo de 18 jugadores.' });
    }

    lobby.players.push({
      player: jugador._id,
      userUid: req.user.uid,
      team,
      joinedAt: new Date()
    });

    await lobby.save();
    res.json({ message: 'Te has unido al lobby exitosamente', lobby });
  } catch (error) {
    res.status(500).json({ message: 'Error al unirse al lobby', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}/join-official:
 *   post:
 *     summary: Unirse como Árbitro o Juez de Línea
 *     tags: [Plaza]
 */
router.post('/lobbies/:id/join-official', verificarToken, validarObjectId, async (req, res) => {
  try {
    const { type } = req.body; // 'principal', 'secundario', 'linea'
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    // Buscar el perfil de jugador (para tener identidad)
    const jugador = await Jugador.findOne({ userId: req.user.uid });
    if (!jugador) {
      return res.status(400).json({ message: 'Debes tener un perfil de jugador para oficiales.' });
    }

    // Validar si ya es oficial
    if (lobby.officials.some(o => o.userUid === req.user.uid)) {
      return res.status(400).json({ message: 'Ya eres oficial en este lobby' });
    }

    // Validar cupos de oficiales
    if (type === 'principal' && lobby.officials.some(o => o.type === 'principal')) {
      return res.status(400).json({ message: 'Ya hay un árbitro principal' });
    }
    if (type === 'secundario' && lobby.officials.some(o => o.type === 'secundario')) {
      return res.status(400).json({ message: 'Ya hay un segundo árbitro' });
    }
    const lineasCount = lobby.officials.filter(o => o.type === 'linea').length;
    if (type === 'linea' && lineasCount >= 4) {
      return res.status(400).json({ message: 'Ya hay 4 jueces de línea' });
    }

    lobby.officials.push({
      player: jugador._id,
      userUid: req.user.uid,
      type,
      confirmed: false
    });

    await lobby.save();
    res.json({ message: `Te has unido como oficial (${type})`, lobby });
  } catch (error) {
    res.status(500).json({ message: 'Error al unirse como oficial', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}/balance-teams:
 *   post:
 *     summary: Balancea los equipos del lobby equitativamente según el ELO (Auto-Balanceo)
 *     tags: [Plaza]
 */
router.post('/lobbies/:id/balance-teams', verificarToken, validarObjectId, async (req, res) => {
  try {
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    // Solo el host o un admin puede balancear
    if (lobby.host !== req.user.uid && req.user.rol !== 'admin') {
      return res.status(403).json({ message: 'No tienes permiso para balancear los equipos de este lobby' });
    }

    if (lobby.players.length < 2) {
      return res.status(400).json({ message: 'Se necesitan al menos 2 jugadores para balancear equipos' });
    }

    // 1. Obtener los ratings de todos los jugadores (Level 1 - Global)
    const playerIds = lobby.players.map(p => p.player);
    const ratings = await PlayerRating.find({
      playerId: { $in: playerIds },
      competenciaId: null, // Global Master
      modalidad: lobby.modalidad
    });

    const ratingMap = ratings.reduce((acc, curr) => {
      acc[curr.playerId.toString()] = curr.rating;
      return acc;
    }, {});

    // 2. Crear lista de jugadores con su ELO (default 0 para unranked)
    const sortedPlayers = lobby.players.map(p => ({
      _id: p._id,
      player: p.player,
      elo: ratingMap[p.player.toString()] || 0
    })).sort((a, b) => b.elo - a.elo); // Descendente

    // 3. Repartir equitativamente (Algoritmo Greedy)
    let totalEloA = 0;
    let totalEloB = 0;
    let countA = 0;
    let countB = 0;
    const maxPerTeam = 9;

    for (const p of sortedPlayers) {
      const targetLobbyPlayer = lobby.players.id(p._id);
      
      // Decisión: ¿A o B? 
      // Balanceamos primero por cantidad de jugadores y luego por ELO acumulado
      let assignToA = false;

      if (countA >= maxPerTeam) {
        assignToA = false;
      } else if (countB >= maxPerTeam) {
        assignToA = true;
      } else {
        // Si hay diferencia de cantidad, priorizar al que tiene menos
        if (countA < countB) {
          assignToA = true;
        } else if (countB < countA) {
          assignToA = false;
        } else {
          // Si tienen la misma cantidad, ir al que tiene menos ELO
          assignToA = totalEloA <= totalEloB;
        }
      }

      if (assignToA) {
        targetLobbyPlayer.team = 'A';
        totalEloA += p.elo;
        countA++;
      } else {
        targetLobbyPlayer.team = 'B';
        totalEloB += p.elo;
        countB++;
      }
    }

    lobby.updatedAt = new Date();
    await lobby.save();

    res.json({
      message: 'Equipos balanceados equitativamente',
      averages: {
        teamA: Math.round(totalEloA / (countA || 1)),
        teamB: Math.round(totalEloB / (countB || 1))
      },
      lobby
    });
  } catch (error) {
    res.status(500).json({ message: 'Error al balancear equipos', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}/check-in:
 *   post:
 *     summary: Confirma asistencia mediante GPS (Geofencing)
 *     tags: [Plaza]
 */
router.post('/lobbies/:id/check-in', verificarToken, validarObjectId, async (req, res) => {
  try {
    const { lat, lng } = req.body; // Coordenadas enviadas por el móvil
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    if (!lat || !lng) {
      return res.status(400).json({ message: 'Se requieren coordenadas GPS para confirmar asistencia.' });
    }

    // 1. Buscar al jugador en el lobby
    const playerEntry = lobby.players.find(p => p.userUid === req.user.uid);
    if (!playerEntry) {
      return res.status(403).json({ message: 'No eres parte de este lobby.' });
    }

    // 2. Calcular distancia (Haversine Formula)
    const toRad = (v) => (v * Math.PI) / 180;
    const R = 6371e3; // Radio de la Tierra en metros
    const φ1 = toRad(lobby.location.coordinates.lat);
    const φ2 = toRad(lat);
    const Δφ = toRad(lat - lobby.location.coordinates.lat);
    const Δλ = toRad(lng - lobby.location.coordinates.lng);

    const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
              Math.cos(φ1) * Math.cos(φ2) *
              Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const distance = R * c; // Distancia en metros

    const MAX_DISTANCE = 150; // 150 metros de margen de error GPS

    if (distance > MAX_DISTANCE) {
      return res.status(400).json({ 
        message: `Estás demasiado lejos del punto de encuentro (${Math.round(distance)}m). Debes estar a menos de ${MAX_DISTANCE}m.`,
        distance: Math.round(distance)
      });
    }

    // 3. Confirmar asistencia
    playerEntry.confirmed = true;
    playerEntry.isAFK = false; // Por si acaso estaba marcado como AFK
    await lobby.save();

    res.json({ 
      message: 'Asistencia confirmada exitosamente. ¡A jugar!',
      distance: Math.round(distance)
    });
  } catch (error) {
    res.status(500).json({ message: 'Error al confirmar asistencia', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}/start:
 *   post:
 *     summary: Inicia el partido oficialmente y designa Capitán Rival por Karma
 *     tags: [Plaza]
 */
router.post('/lobbies/:id/start', verificarToken, validarObjectId, async (req, res) => {
  try {
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    // Solo el host puede iniciar
    if (lobby.host !== req.user.uid) {
      return res.status(403).json({ message: 'Solo el Host puede iniciar el partido' });
    }

    // 1. Validar que haya jugadores confirmados en ambos equipos
    const confirmedA = lobby.players.filter(p => p.team === 'A' && p.confirmed);
    const confirmedB = lobby.players.filter(p => p.team === 'B' && p.confirmed);

    if (confirmedA.length < 1 || confirmedB.length < 1) {
      return res.status(400).json({ message: 'Se necesita al menos un jugador confirmado en cada equipo para iniciar.' });
    }

    // 2. Elegir el Capitán Rival (el que no está en el equipo del Host)
    const hostEntry = lobby.players.find(p => p.userUid === lobby.host);
    const hostTeam = hostEntry ? hostEntry.team : 'A';
    const rivalTeamPlayers = hostTeam === 'A' ? confirmedB : confirmedA;

    // Calcular Karma para elegir el mejor representante
    const playerIdsRival = rivalTeamPlayers.map(p => p.player);
    const karmaStats = await KarmaLog.aggregate([
      { $match: { targetPlayer: { $in: playerIdsRival } } },
      { $group: { _id: '$targetPlayer', totalKarma: { $sum: '$points' } } }
    ]);

    const karmaMap = karmaStats.reduce((acc, curr) => {
      acc[curr._id.toString()] = curr.totalKarma;
      return acc;
    }, {});

    // Elegir el de mayor Karma
    let bestKarma = -Infinity;
    let captainUid = rivalTeamPlayers[0].userUid;

    for (const p of rivalTeamPlayers) {
      const pKarma = karmaMap[p.player.toString()] || 0;
      if (pKarma > bestKarma) {
        bestKarma = pKarma;
        captainUid = p.userUid;
      }
    }

    lobby.rivalCaptainUid = captainUid;
    lobby.status = 'playing';
    
    // Marcar como AFK a los que no confirmaron antes de iniciar
    lobby.players.forEach(p => {
      if (!p.confirmed) p.isAFK = true;
    });

    await lobby.save();

    res.json({ 
      message: 'Partido iniciado. ¡Buena suerte!', 
      rivalCaptainUid: captainUid,
      lobby 
    });
  } catch (error) {
    res.status(500).json({ message: 'Error al iniciar partido', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}/leave:
 *   post:
 *     summary: Salir de un lobby
 *     tags: [Plaza]
 */
router.post('/lobbies/:id/leave', verificarToken, validarObjectId, async (req, res) => {
  try {
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    if (lobby.status === 'playing' || lobby.status === 'finished') {
      return res.status(400).json({ message: 'No puedes salir de un partido que ya está en curso o finalizado' });
    }

    const initialLength = lobby.players.length;
    lobby.players = lobby.players.filter(p => p.userUid !== req.user.uid);

    if (lobby.players.length === initialLength) {
      return res.status(400).json({ message: 'No eres parte de este lobby' });
    }

    // Si el host se va y no hay más jugadores, tal vez cancelar?
    // O simplemente dejar que otro sea host? Por ahora solo quitamos.
    if (lobby.host === req.user.uid && lobby.players.length > 0) {
      lobby.host = lobby.players[0].userUid; // Transfer host to next player
    }

    await lobby.save();
    res.json({ message: 'Has salido del lobby', lobby });
  } catch (error) {
    res.status(500).json({ message: 'Error al salir del lobby', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}:
 *   delete:
 *     summary: (Host/Admin) Cancela/Elimina un lobby
 *     tags: [Plaza]
 */
router.delete('/lobbies/:id', verificarToken, cargarRolDesdeBD, validarObjectId, async (req, res) => {
  try {
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    // Solo el host o un admin global pueden eliminar el lobby
    if (lobby.host !== req.user.uid && req.user.rol !== 'admin') {
      return res.status(403).json({ message: 'No tienes permiso para eliminar este lobby' });
    }

    // Permitir a los admins borrar incluso si está en juego (para limpieza)
    if (req.user.rol !== 'admin' && (lobby.status === 'playing' || lobby.status === 'finished')) {
      return res.status(400).json({ message: 'No se puede eliminar un partido en curso o finalizado por esta vía. Contacta con soporte.' });
    }

    await lobby.deleteOne();
    res.json({ message: 'Lobby cancelado y eliminado correctamente' });
  } catch (error) {
    res.status(500).json({ message: 'Error al eliminar lobby', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}/cancel-request:
 *   post:
 *     summary: Solicita o confirma la cancelación mutua de un partido en curso
 *     tags: [Plaza]
 */
router.post('/lobbies/:id/cancel-request', verificarToken, validarObjectId, async (req, res) => {
  try {
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    if (lobby.status !== 'playing') {
      return res.status(400).json({ message: 'Solo se puede solicitar cancelación mutua durante un partido en curso.' });
    }

    const isHost = lobby.host === req.user.uid;
    const isRivalCaptain = lobby.rivalCaptainUid === req.user.uid;

    if (!isHost && !isRivalCaptain) {
      return res.status(403).json({ message: 'Solo el Host o el Capitán Rival pueden participar en la cancelación mutua.' });
    }

    if (isHost) lobby.cancelRequest.hostRequested = true;
    if (isRivalCaptain) lobby.cancelRequest.rivalConfirmed = true;

    // Si ambos han aceptado, eliminamos el lobby
    if (lobby.cancelRequest.hostRequested && lobby.cancelRequest.rivalConfirmed) {
      await lobby.deleteOne();
      return res.json({ 
        message: 'Partido cancelado por mutuo acuerdo. El lobby ha sido eliminado.', 
        cancelled: true 
      });
    }

    await lobby.save();
    res.json({ 
      message: isHost ? 'Solicitud de cancelación enviada. Esperando confirmación del Capitán Rival.' : 'Cancelación confirmada. Esperando al Host.',
      cancelRequest: lobby.cancelRequest,
      cancelled: false
    });
  } catch (error) {
    res.status(500).json({ message: 'Error al procesar cancelación mutua', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}/result:
 *   post:
 *     summary: Carga el resultado del partido de plaza (Inicia el consenso)
 *     tags: [Plaza]
 */
router.post('/lobbies/:id/result', verificarToken, validarObjectId, async (req, res) => {
  try {
    const { scoreA, scoreB, sets } = req.body;
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    // Autoridades permitidas para iniciar carga: Host o Árbitro Principal
    const isHost = lobby.host === req.user.uid;
    const isPrincipalOfficial = lobby.officials.some(o => o.userUid === req.user.uid && o.type === 'principal');

    if (!isHost && !isPrincipalOfficial) {
      return res.status(403).json({ message: 'Solo el Host o el Árbitro Principal pueden iniciar la carga de resultados' });
    }

    // Una vez cerrado, el resultado ya sumó al ranking y no se vuelve a cargar.
    if (lobby.status !== 'playing') {
      return res.status(409).json({ message: 'Solo se puede cargar el resultado de un partido en curso.' });
    }

    lobby.result = {
      scoreA,
      scoreB,
      submittedBy: req.user.uid,
      confirmedByHost: isHost,
      confirmedByOpponent: false,
      validatedByOfficial: isPrincipalOfficial, // Si lo sube el árbitro, ya cuenta como validado por él
      disputed: false
    };

    // Almacenar el detalle de los sets si vienen en la petición
    if (sets && Array.isArray(sets)) {
      lobby.matchData.sets = sets.map(s => ({
        winner: s.teamAScore > s.teamBScore ? 'A' : (s.teamBScore > s.teamAScore ? 'B' : 'empate'),
        scoreA: s.teamAScore,
        scoreB: s.teamBScore,
        timestamp: s.time ? new Date(Date.now() - (s.time)) : new Date() // Ajuste aproximado
      }));
    }
    
    // Si lo sube el host, queda pendiente de confirmación del árbitro o del capitán rival
    await lobby.save();

    res.json({ message: 'Resultado cargado. Esperando consenso de otra autoridad.', lobby });
  } catch (error) {
    res.status(500).json({ message: 'Error al cargar resultado', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}/confirm:
 *   post:
 *     summary: Confirma el resultado cargado (Sistema de Consenso 2 de 3)
 *     tags: [Plaza]
 */
router.post('/lobbies/:id/confirm', verificarToken, validarObjectId, async (req, res) => {
  try {
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    if (lobby.status !== 'playing') {
      return res.status(409).json({ message: 'Este partido no está en curso: su resultado ya no se puede confirmar.' });
    }

    if (!lobby.result.submittedBy) {
      return res.status(400).json({ message: 'No hay resultados pendientes de confirmación' });
    }

    if (lobby.result.submittedBy === req.user.uid) {
      return res.status(400).json({ message: 'No puedes confirmar tu propio resultado. Otra autoridad debe validarlo.' });
    }

    // Quién está intentando confirmar?
    const isHost = lobby.host === req.user.uid;
    const isPrincipalOfficial = lobby.officials.some(o => o.userUid === req.user.uid && o.type === 'principal');
    const isRivalCaptain = lobby.rivalCaptainUid === req.user.uid;

    // Consenso: Solo puede confirmar el Host, el Árbitro o el Capitán Rival (B)
    if (!isHost && !isPrincipalOfficial && !isRivalCaptain) {
      return res.status(403).json({ message: 'Solo el Host, el Árbitro Principal o el Capitán Rival pueden confirmar este resultado' });
    }

    // Actualizar estados de validación
    if (isPrincipalOfficial) lobby.result.validatedByOfficial = true;
    if (isRivalCaptain) lobby.result.confirmedByOpponent = true;
    if (isHost) lobby.result.confirmedByHost = true;

    // Condición de finalización según lógica de consenso reforzada:
    // Se requiere que TANTO el Host como el Rival Captain confirmen el resultado,
    // incluso si un Oficial intervino (para asegurar máxima transparencia).
    const bothCaptainsConfirmed = lobby.result.confirmedByHost && lobby.result.confirmedByOpponent;

    if (!bothCaptainsConfirmed) {
      await lobby.save();
      return res.json({ message: 'Confirmación registrada. Falta la otra contraparte.', lobby });
    }

    const teamAPlayers = lobby.players.filter(p => p.team === 'A').map(p => p.player);
    const teamBPlayers = lobby.players.filter(p => p.team === 'B').map(p => p.player);
    const afkPlayers = lobby.players.filter(p => !p.confirmed).map(p => p.player);

    // Peso en el ranking global según qué tan validado está el resultado.
    // Multiplicador base: 0.5 si hay árbitro principal validando, 0.3 si es solo entre capitanes.
    let multiplier = lobby.result.validatedByOfficial ? 0.5 : 0.3;

    // Bono por Karma (Confianza de la plaza)
    // Usuarios con alto Karma aumentan la "seriedad" del partido
    const participantIds = lobby.players.map(p => p.player);
    const karmaData = await KarmaLog.aggregate([
      { $match: { targetPlayer: { $in: participantIds } } },
      { $group: { _id: null, total: { $sum: "$points" } } }
    ]);
    const avgKarma = karmaData.length > 0 ? (karmaData[0].total / participantIds.length) : 0;
    
    if (avgKarma > 100) multiplier += 0.2;
    else if (avgKarma > 50) multiplier += 0.1;

    // Cap máximo del multiplicador para Plazas: 0.7x
    multiplier = Math.min(0.7, multiplier);

    // Cerrar el lobby es atómico: de dos confirmaciones simultáneas, sólo una crea el partido.
    const cerrado = await Lobby.findOneAndUpdate(
      {
        _id: lobby._id,
        status: 'playing',
        'result.submittedBy': lobby.result.submittedBy,
        'result.scoreA': lobby.result.scoreA,
        'result.scoreB': lobby.result.scoreB,
      },
      { $set: { status: 'finished' } },
    );
    if (!cerrado) {
      return res.status(409).json({ message: 'El resultado cambió o ya fue confirmado. Actualizá el lobby.' });
    }
    lobby.status = 'finished';

    // El partido se crea sin finalizar, se cargan los equipos y recién ahí se finaliza: el hook de
    // Partido aplica el ranking igual que en cualquier otro partido.
    let match;
    try {
      match = await Partido.create({
        modalidad: lobby.modalidad,
        categoria: lobby.categoria,
        fecha: lobby.scheduledDate,
        creadoPor: lobby.host,
        marcadorLocal: lobby.result.scoreA,
        marcadorVisitante: lobby.result.scoreB,
        // No tiene SetPartido: sin esto, el marcador se recalcularía a 0-0.
        marcadorModificadoManualmente: true,
        isRanked: true,
        rankedMeta: {
          modalidad: lobby.modalidad,
          categoria: lobby.categoria,
          teamColors: { local: 'rojo', visitante: 'azul' },
          afkPlayers,
          multiplicador: multiplier
        }
      });
      await MatchTeam.create([
        { partidoId: match._id, color: 'rojo', players: teamAPlayers },
        { partidoId: match._id, color: 'azul', players: teamBPlayers }
      ]);
      match.estado = 'finalizado';
      await match.save();
      if (!match.rankedMeta.applied) throw new Error('No se pudo aplicar el ranking del partido');
    } catch (err) {
      // Nada a medias: se deshace todo y el lobby vuelve a quedar pendiente de confirmar.
      if (match) {
        await revertRankedResult(match._id.toString());
        await MatchTeam.deleteMany({ partidoId: match._id });
        await Partido.deleteOne({ _id: match._id });
      }
      await Lobby.updateOne({ _id: lobby._id }, { $set: { status: 'playing' } });
      throw err;
    }

    lobby.matchId = match._id;
    lobby.appliedMultiplier = multiplier;
    lobby.avgKarma = Math.round(avgKarma);
    
    await lobby.save();

    res.json({ 
      message: 'Consenso alcanzado. El partido ha sido finalizado.', 
      lobby, 
      matchId: match._id,
      appliedMultiplier: multiplier,
      avgKarma: Math.round(avgKarma)
    });
  } catch (error) {
    res.status(500).json({ message: 'Error al confirmar resultado', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}/rate:
 *   post:
 *     summary: Califica la conducta de los jugadores tras un partido
 *     tags: [Plaza]
 */
router.post('/lobbies/:id/rate', verificarToken, validarObjectId, async (req, res) => {
  try {
    const { ratings } = req.body; // Array de { playerId, type, comment }
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    if (lobby.status !== 'finished') {
      return res.status(400).json({ message: 'Solo se puede calificar tras finalizar el partido.' });
    }

    if (lobby.votedUsers.includes(req.user.uid)) {
      return res.status(400).json({ message: 'Ya has emitido tus calificaciones para este partido.' });
    }

    // Verificar que el usuario participó en el lobby
    const participated = lobby.players.some(p => p.userUid === req.user.uid) || 
                         lobby.officials.some(o => o.userUid === req.user.uid) ||
                         lobby.host === req.user.uid;

    if (!participated) {
      return res.status(403).json({ message: 'No participaste en este partido.' });
    }

    const logs = [];
    for (const rate of ratings) {
      // Ignorar si no hay playerId o es él mismo
      if (!rate.playerId || rate.userUid === req.user.uid) continue;

      let points = 0;
      switch (rate.type) {
        case 'positive': points = 5; break;
        case 'negative': points = -10; break;
        case 'fair-play': points = 8; break;
        case 'mvp': points = 15; break;
        case 'no-show': points = -20; break;
        default: points = 0;
      }

      logs.push({
        targetPlayer: rate.playerId,
        fromUser: req.user.uid,
        lobbyId: lobby._id,
        type: rate.type,
        points,
        comment: rate.comment || ''
      });
    }

    if (logs.length > 0) {
      await KarmaLog.insertMany(logs, { ordered: false }).catch(err => {
        console.warn('Algunas calificaciones ya existían:', err.message);
      });
    }

    lobby.votedUsers.push(req.user.uid);
    await lobby.save();

    res.json({ message: 'Calificaciones registradas correctamente.' });
  } catch (error) {
    res.status(500).json({ message: 'Error al registrar calificaciones', error: error.message });
  }
});

/**
 * @swagger
 * /api/plaza/lobbies/{id}/report-authority:
 *   post:
 *     summary: Reportar que una autoridad (Host, Capitán Rival u Oficial) está inactiva/ausente
 *     tags: [Plaza]
 */
router.post('/lobbies/:id/report-authority', verificarToken, validarObjectId, async (req, res) => {
  try {
    const { targetRole } = req.body; // 'host', 'rivalCaptain', 'official'
    const lobby = await Lobby.findById(req.params.id);
    if (!lobby) return res.status(404).json({ message: 'Lobby no encontrado' });

    if (lobby.status !== 'playing' && !lobby.result.submittedBy) {
       // Si no ha empezado o no hay resultado esperando, tal vez no sea crítico, 
       // pero permitimos reportar si ya están en juego.
       if (lobby.status !== 'playing' && lobby.status !== 'full') {
         return res.status(400).json({ message: 'Solo se puede reportar inactividad durante un partido o lobby lleno.' });
       }
    }

    // Verificar que el reportero sea parte del lobby
    const isPlayer = lobby.players.some(p => p.userUid === req.user.uid);
    const isOfficial = lobby.officials.some(o => o.userUid === req.user.uid);
    if (!isPlayer && !isOfficial) {
      return res.status(403).json({ message: 'No eres parte de este lobby.' });
    }

    // Evitar duplicados de reportes del mismo usuario para el mismo rol
    const alreadyReported = lobby.authorityInactivityReports.some(
      r => r.fromUser === req.user.uid && r.targetRole === targetRole
    );
    if (alreadyReported) {
      return res.status(400).json({ message: 'Ya has reportado a esta autoridad.' });
    }

    lobby.authorityInactivityReports.push({
      fromUser: req.user.uid,
      targetRole,
      timestamp: new Date()
    });

    // Calcular consenso (> 50% de los participantes activos)
    const reportsForRole = lobby.authorityInactivityReports.filter(r => r.targetRole === targetRole).length;
    const totalParticipants = lobby.players.length + lobby.officials.length;
    const threshold = totalParticipants / 2;

    let reassigned = false;
    let message = 'Reporte registrado.';

    if (reportsForRole >= threshold) {
      reassigned = true;
      // LOGICA DE REASIGNACIÓN
      if (targetRole === 'official') {
        const principalIdx = lobby.officials.findIndex(o => o.type === 'principal');
        if (principalIdx !== -1) {
          const secondaryIdx = lobby.officials.findIndex(o => o.type === 'secundario');
          if (secondaryIdx !== -1) {
            // Promover al secundario y degradar al principal original
            lobby.officials[secondaryIdx].type = 'principal';
            lobby.officials[principalIdx].type = 'secundario';
            message = 'El Oficial Principal ha sido relevado por inactividad. El Oficial Secundario ha sido promovido.';
          } else {
            // No hay más oficiales, el principal pasa a ser secundario (pierde control)
            // pero se mantiene en la lista para que pueda ser calificado al final.
            lobby.officials[principalIdx].type = 'secundario';
            lobby.requireOfficial = false;
            message = 'El Oficial ha sido relevado por inactividad. El partido continuará bajo consenso de capitanes.';
          }
        }
      } else if (targetRole === 'host' || targetRole === 'rivalCaptain') {
        // Para Host o Rival Captain, buscamos al de mayor Karma entre los candidatos
        const candidateUids = targetRole === 'host' 
          ? lobby.players.filter(p => p.userUid !== lobby.host).map(p => p.userUid)
          : lobby.players.filter(p => p.team !== (lobby.players.find(h => h.userUid === lobby.host)?.team || 'A') && p.userUid !== lobby.rivalCaptainUid).map(p => p.userUid);

        if (candidateUids.length > 0) {
          const candidateStats = await KarmaLog.aggregate([
            { $match: { targetPlayer: { $in: candidateUids } } },
            { $group: { _id: "$targetPlayer", total: { $sum: "$points" } } },
            { $sort: { total: -1 } },
            { $limit: 1 }
          ]);

          const newWinnerUid = candidateStats.length > 0 ? candidateStats[0]._id : candidateUids[0];
          
          if (targetRole === 'host') {
            lobby.host = newWinnerUid;
            message = 'El Host ha sido reasignado al jugador con mayor reputación debido a inactividad.';
          } else {
            lobby.rivalCaptainUid = newWinnerUid;
            message = 'El Capitán Rival ha sido reasignado al jugador con mayor reputación debido a inactividad.';
          }
        }
      }
      
      // Limpiar reportes de ese rol una vez reasignado para permitir futuros reportes si el nuevo también falla
      lobby.authorityInactivityReports = lobby.authorityInactivityReports.filter(r => r.targetRole !== targetRole);
    }

    await lobby.save();
    res.json({ message, reassigned, lobby });
  } catch (error) {
    res.status(500).json({ message: 'Error al reportar inactividad', error: error.message });
  }
});

export default router;
