// services/bajaTemporadaService.js
//
// "No participamos": el equipo que entró directo a una temporada se baja solo, hasta que empiece.
// Después, sacarlo es decisión de la organización.
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import ParticipacionFase from '../models/Equipo/ParticipacionFase.js';
import Partido from '../models/Partido/Partido.js';
import { hasTeamPermission } from './teamPermissionService.js';
import { adminsDeLaOrganizacion, avisarSinBloquear, crear } from './notificacionService.js';

export class BajaError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const puedeBajarlo = ({ equipoId, uid, rol }) =>
  hasTeamPermission({ equipoId: String(equipoId), usuarioId: uid, rolGlobal: rol, permission: 'members.manage' });

const sinEmpezar = (t) => t?.estado === 'en_creacion' && (!t.fechaInicio || new Date(t.fechaInicio) > new Date());
const delEquipo = (temporada, equipo) => ({ temporada, $or: [{ equipoLocal: equipo }, { equipoVisitante: equipo }] });
const yaJugo = (temporada, equipo) => Partido.exists({ ...delEquipo(temporada, equipo), estado: { $in: ['en_juego', 'finalizado'] } });
const conLiga = { path: 'temporada', select: 'nombre estado fechaInicio competencia', populate: { path: 'competencia', select: 'nombre organizacion creadoPor administradores', populate: { path: 'organizacion', select: 'nombre' } } };

/** Temporadas en las que el equipo está inscripto y todavía se puede bajar. */
export async function temporadasPorEmpezar({ equipoId, uid, rol }) {
  if (!(await puedeBajarlo({ equipoId, uid, rol }))) return [];
  const pts = await ParticipacionTemporada.find({ equipo: equipoId, estado: 'activo' }).populate(conLiga).lean();
  const salida = [];
  for (const pt of pts) {
    // Sin fecha de inicio no hay forma de saber si es vieja: no se ofrece.
    if (!pt.temporada?.competencia || !pt.temporada.fechaInicio || !sinEmpezar(pt.temporada)) continue;
    if (await yaJugo(pt.temporada._id, equipoId)) continue;
    salida.push({
      _id: pt._id,
      temporada: pt.temporada.nombre,
      fechaInicio: pt.temporada.fechaInicio,
      competencia: { _id: pt.temporada.competencia._id, nombre: pt.temporada.competencia.nombre },
      organizacion: pt.temporada.competencia.organizacion?.nombre ?? null,
    });
  }
  return salida.sort((a, b) => new Date(a.fechaInicio) - new Date(b.fechaInicio));
}

export async function darDeBaja({ participacionId, uid, rol }) {
  const pt = await ParticipacionTemporada.findById(participacionId).populate(conLiga).populate('equipo', 'nombre');
  if (!pt?.equipo) throw new BajaError(404, 'No encontramos esa inscripción.');
  const equipoId = pt.equipo._id;
  if (!(await puedeBajarlo({ equipoId, uid, rol }))) throw new BajaError(403, 'Sólo quien administra el equipo puede bajarlo.');
  if (pt.estado !== 'activo') throw new BajaError(409, 'El equipo ya no está en esa temporada.');
  if (!sinEmpezar(pt.temporada) || (await yaJugo(pt.temporada._id, equipoId))) {
    throw new BajaError(409, 'La temporada ya empezó: para bajarse, hablen con la organización.');
  }

  // La inscripción cambia al final: si algo falla en el medio, tocar el botón de nuevo lo completa.
  // Los partidos se guardan de a uno para que corran sus avisos (convocatorias, árbitros).
  const partidos = await Partido.find({ ...delEquipo(pt.temporada._id, equipoId), estado: 'programado' });
  for (const p of partidos) {
    p.estado = 'cancelado';
    await p.save();
  }
  await ParticipacionFase.deleteMany({ participacionTemporada: pt._id });
  const cambio = await ParticipacionTemporada.updateOne({ _id: pt._id, estado: 'activo' }, { $set: { estado: 'baja' } });

  if (cambio.modifiedCount) {
    avisarSinBloquear(async () => {
      const liga = pt.temporada.competencia;
      const deLaOrg = liga?.organizacion ? await adminsDeLaOrganizacion(liga.organizacion._id) : [];
      const cola = partidos.length
        ? `Se ${partidos.length === 1 ? 'canceló 1 partido' : `cancelaron ${partidos.length} partidos`}: revisá si hay que rearmar el fixture.`
        : 'No tenía partidos armados.';
      await crear([...deLaOrg, liga?.creadoPor, ...(liga?.administradores ?? [])], {
        tipo: 'equipo-no-participa',
        titulo: `${pt.equipo.nombre} no participa de ${liga?.nombre ?? 'la liga'}`.slice(0, 160),
        mensaje: `Se bajó de la temporada ${pt.temporada.nombre}. ${cola}`,
        link: `/competencias/${liga?._id}`,
        app: 'organizaciones',
        entidad: 'participacion-temporada',
        entidadId: pt._id,
        excluir: [uid],
      });
    });
  }
  return { partidosCancelados: partidos.length };
}
