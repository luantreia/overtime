// services/lodJugadorService.js
//
// Todo lo de LoD de un jugador en una consulta: en qué rankings está, sus partidos rankeados y los
// lobbies de La Plaza en los que está anotado. LoD = partido con `isRanked`, con o sin competencia.

import Partido from '../models/Partido/Partido.js';
import MatchTeam from '../models/Partido/MatchTeam.js';
import MatchPlayer from '../models/Partido/MatchPlayer.js';
import PlayerRating from '../models/Jugador/PlayerRating.js';
import Lobby from '../models/Plaza/Lobby.js';
import Competencia from '../models/Competencia/Competencia.js';
import { resolveSnapshotOutcome } from './ratingService.js';
import { tieneFechaConfirmada } from '../utils/nombresPartido.js';

const LIMITE_PARTIDOS = 500;
const refConNombre = (doc) => (doc ? { _id: String(doc._id), nombre: doc.nombre } : null);

export async function obtenerLodDeJugador(jugadorId) {
  const [equipos, ratings, lobbies] = await Promise.all([
    MatchTeam.find({ players: jugadorId }).select('partidoId color').lean(),
    // Sólo el histórico: los cuartos se piden aparte, con /ranked/periods y /ranked/players/:id/detail.
    PlayerRating.find({ playerId: jugadorId, temporadaId: null, matchesPlayed: { $gt: 0 } })
      .sort({ matchesPlayed: -1 })
      .lean(),
    Lobby.find({ 'players.player': jugadorId, status: { $in: ['open', 'full', 'playing'] } })
      .select('title scheduledDate status modalidad categoria location.name')
      .sort({ scheduledDate: 1 })
      .lean(),
  ]);

  const colorPorPartido = new Map(equipos.map((e) => [String(e.partidoId), e.color]));
  const partidos = await Partido.find({ _id: { $in: equipos.map((e) => e.partidoId) }, isRanked: true })
    .select('fecha fechaConfirmada jornada estado modalidad categoria competencia ubicacion marcadorLocal marcadorVisitante rankedMeta.teamColors')
    .populate('competencia', 'nombre')
    .sort({ fecha: -1 })
    .limit(LIMITE_PARTIDOS)
    .lean();

  // Lo que sumó en el ranking global histórico: todo partido LoD pasa por ahí.
  const aplicados = await MatchPlayer.find({
    playerId: jugadorId,
    partidoId: { $in: partidos.map((p) => p._id) },
    competenciaId: null,
    temporadaId: null,
    delta: { $ne: null },
  }).select('partidoId delta outcome win isAFK').lean();
  const aplicadoPorPartido = new Map(aplicados.map((m) => [String(m.partidoId), m]));

  const competencias = await Competencia.find({ _id: { $in: ratings.map((r) => r.competenciaId).filter(Boolean) } })
    .select('nombre').lean();
  const competenciaPorId = new Map(competencias.map((c) => [String(c._id), c]));

  return {
    rankings: ratings
      // El rating de una competencia borrada queda huérfano: sin esto se vería como otro global.
      .filter((r) => !r.competenciaId || competenciaPorId.has(String(r.competenciaId)))
      .map((r) => ({
        competencia: refConNombre(competenciaPorId.get(String(r.competenciaId))),
        modalidad: r.modalidad ?? null,
        categoria: r.categoria ?? null,
        rating: r.rating,
        matchesPlayed: r.matchesPlayed,
      })),
    partidos: partidos.map((p) => {
      const color = colorPorPartido.get(String(p._id));
      const esLocal = color === (p.rankedMeta?.teamColors?.local || 'rojo');
      const m = aplicadoPorPartido.get(String(p._id));
      return {
        _id: String(p._id),
        fecha: p.fecha,
        fechaConfirmada: tieneFechaConfirmada(p),
        estado: p.estado,
        modalidad: p.modalidad,
        categoria: p.categoria,
        lugar: p.ubicacion || null,
        competencia: refConNombre(p.competencia),
        color,
        marcadorPropio: (esLocal ? p.marcadorLocal : p.marcadorVisitante) ?? 0,
        marcadorRival: (esLocal ? p.marcadorVisitante : p.marcadorLocal) ?? 0,
        delta: m?.delta ?? null,
        resultado: m ? resolveSnapshotOutcome(m) : null,
      };
    }),
    lobbies: lobbies.map((l) => ({
      _id: String(l._id),
      titulo: l.title,
      fecha: l.scheduledDate,
      estado: l.status,
      modalidad: l.modalidad,
      categoria: l.categoria,
      lugar: l.location?.name || null,
    })),
  };
}
