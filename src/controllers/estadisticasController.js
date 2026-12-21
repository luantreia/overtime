// controllers/estadisticasController.js
import EstadisticasJugadorPartido from '../models/Jugador/EstadisticasJugadorPartido.js';
import EstadisticasEquipoPartido from '../models/Equipo/EstadisticasEquipoPartido.js';
import JugadorPartido from '../models/Jugador/JugadorPartido.js';
import EquipoPartido from '../models/Equipo/EquipoPartido.js';
import Jugador from '../models/Jugador/Jugador.js';
import logger from '../utils/logger.js';
import { hasTeamPermission } from '../services/teamPermissionService.js';

// Todo lo que no fue rechazado, para quien tiene derecho a ver el detalle interno.
const ESTADOS_INTERNOS = ['privada', 'pendiente_aprobacion', 'organizacion', 'publica'];
// Lo único que puede ver alguien de afuera.
const ESTADOS_PUBLICOS = ['publica'];

/**
 * Estos resúmenes agregan sobre las colecciones de estadísticas sin pasar por las
 * rutas que filtran visibilidad, así que el filtro va acá: sin esto, cualquiera
 * que pidiera el resumen recibía los totales de estadísticas privadas.
 */
async function puedeVerPrivadasDeEquipo(req, equipoId) {
  return hasTeamPermission({
    equipoId,
    usuarioId: req.user?.uid,
    rolGlobal: req.user?.rol,
    permission: 'stats.view_private',
  });
}

async function puedeVerPrivadasDeJugador(req, jugadorId) {
  const uid = req.user?.uid;
  if (!uid) return false;
  if ((req.user?.rol || '').toLowerCase() === 'admin') return true;

  const jugador = await Jugador.findById(jugadorId).select('userId administradores creadoPor').lean();
  if (!jugador) return false;

  if (String(jugador.userId || '') === String(uid)) return true;
  if (String(jugador.creadoPor || '') === String(uid)) return true;
  return (jugador.administradores || []).some((adminId) => String(adminId) === String(uid));
}

/**
 * Obtiene el resumen de estadísticas para un jugador
 * Agrega todas las estadísticas de todos los partidos del jugador
 */
export async function obtenerResumenEstadisticasJugador(req, res) {
  try {
    const { jugadorId } = req.params;

    // El resumen agrega estadísticas privadas: sólo el dueño de la ficha,
    // quien la administra o un Super Admin.
    if (!(await puedeVerPrivadasDeJugador(req, jugadorId))) {
      return res.status(403).json({ message: 'No tenés permiso para ver estas estadísticas' });
    }

    // Obtener todos los registros de JugadorPartido para este jugador
    const jugadorPartidos = await JugadorPartido.find({ jugador: jugadorId })
      .select('_id partido')
      .populate({
        path: 'partido',
        select: 'fecha nombrePartido equipoLocal equipoVisitante',
        populate: [
          { path: 'equipoLocal', select: 'nombre' },
          { path: 'equipoVisitante', select: 'nombre' },
        ],
      })
      .lean();

    if (jugadorPartidos.length === 0) {
      return res.json({
        jugador: jugadorId,
        partidosJugados: 0,
        totales: {
          throws: 0,
          hits: 0,
          outs: 0,
          catches: 0,
        },
      });
    }

    const jugadorPartidoIds = jugadorPartidos.map((jp) => jp._id);

    const verPrivadas = await puedeVerPrivadasDeJugador(req, jugadorId);
    const estadosVisibles = verPrivadas ? ESTADOS_INTERNOS : ESTADOS_PUBLICOS;

    // Agregar estadísticas de todos los partidos
    const resumen = await EstadisticasJugadorPartido.aggregate([
      {
        $match: {
          jugadorPartido: { $in: jugadorPartidoIds },
          estadoPublicacion: { $in: estadosVisibles },
        },
      },
      {
        $group: {
          _id: null,
          throws: { $sum: '$throws' },
          hits: { $sum: '$hits' },
          outs: { $sum: '$outs' },
          catches: { $sum: '$catches' },
          partidosJugados: { $sum: 1 },
        },
      },
    ]);

    if (resumen.length === 0) {
      return res.json({
        jugador: jugadorId,
        partidosJugados: 0,
        totales: {
          throws: 0,
          hits: 0,
          outs: 0,
          catches: 0,
        },
      });
    }

    const totales = resumen[0];

    // Detalle por partido (lo muestra la tabla "Estadísticas por partido" del Manager),
    // con el mismo filtro de visibilidad que los totales.
    const filas = await EstadisticasJugadorPartido.find({
      jugadorPartido: { $in: jugadorPartidoIds },
      estadoPublicacion: { $in: estadosVisibles },
    })
      .select('jugadorPartido throws hits outs catches')
      .lean();
    const partidoPorJp = new Map(jugadorPartidos.map((jp) => [String(jp._id), jp.partido]));
    const estadisticasPorPartido = filas
      .map((f) => {
        const p = partidoPorJp.get(String(f.jugadorPartido));
        const local = p?.equipoLocal?.nombre;
        const visitante = p?.equipoVisitante?.nombre;
        return {
          _id: f._id,
          partido: p?._id ?? null,
          fecha: p?.fecha ?? null,
          nombrePartido: p?.nombrePartido || (local && visitante ? `${local} vs ${visitante}` : null),
          throws: f.throws || 0,
          hits: f.hits || 0,
          outs: f.outs || 0,
          catches: f.catches || 0,
        };
      })
      .sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));

    res.json({
      jugador: jugadorId,
      estadisticasPorPartido,
      partidosJugados: totales.partidosJugados,
      totales: {
        throws: totales.throws || 0,
        hits: totales.hits || 0,
        outs: totales.outs || 0,
        catches: totales.catches || 0,
      },
    });
  } catch (error) {
    logger.error('Error al obtener resumen de estadísticas del jugador:', error);
    res.status(500).json({ error: error.message || 'Error al obtener resumen de estadísticas.' });
  }
}

/**
 * Obtiene el resumen de estadísticas para un equipo
 * Agrega todas las estadísticas de todos los partidos del equipo
 */
export async function obtenerResumenEstadisticasEquipo(req, res) {
  try {
    const { equipoId } = req.params;

    // Obtener todos los registros de EquipoPartido para este equipo
    const equipoPartidos = await EquipoPartido.find({ equipo: equipoId })
      .select('_id')
      .lean();

    if (equipoPartidos.length === 0) {
      return res.json({
        equipo: equipoId,
        partidosJugados: 0,
        totales: {
          throws: 0,
          hits: 0,
          outs: 0,
          catches: 0,
        },
      });
    }

    const equipoPartidoIds = equipoPartidos.map((ep) => ep._id);

    const verPrivadas = await puedeVerPrivadasDeEquipo(req, equipoId);
    const estadosVisibles = verPrivadas ? ESTADOS_INTERNOS : ESTADOS_PUBLICOS;

    // Agregar estadísticas de todos los partidos
    const resumen = await EstadisticasEquipoPartido.aggregate([
      {
        $match: {
          equipoPartido: { $in: equipoPartidoIds },
          estadoPublicacion: { $in: estadosVisibles },
        },
      },
      {
        $group: {
          _id: null,
          throws: { $sum: '$throws' },
          hits: { $sum: '$hits' },
          outs: { $sum: '$outs' },
          catches: { $sum: '$catches' },
          partidosJugados: { $sum: 1 },
        },
      },
    ]);

    if (resumen.length === 0) {
      return res.json({
        equipo: equipoId,
        partidosJugados: 0,
        totales: {
          throws: 0,
          hits: 0,
          outs: 0,
          catches: 0,
        },
      });
    }

    const totales = resumen[0];

    res.json({
      equipo: equipoId,
      partidosJugados: totales.partidosJugados,
      totales: {
        throws: totales.throws || 0,
        hits: totales.hits || 0,
        outs: totales.outs || 0,
        catches: totales.catches || 0,
      },
    });
  } catch (error) {
    logger.error('Error al obtener resumen de estadísticas del equipo:', error);
    res.status(500).json({ error: error.message || 'Error al obtener resumen de estadísticas.' });
  }
}
