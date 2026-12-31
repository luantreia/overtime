// services/temporadasDeSusEquipos.js
//
// Temporadas que juegan los equipos de un jugador aunque la organización no lo haya anotado en la
// lista de jugadores (la lista es opcional). Sólo las que se pisan con su contrato y, si es
// jugador, las de una categoría que puede jugar.
import Jugador from '../models/Jugador/Jugador.js';
import JugadorEquipo from '../models/Jugador/JugadorEquipo.js';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import { seSolapan } from './contratoEquipoService.js';
import { jugadorElegiblePorCategoria } from './categoriaElegibilidadService.js';

/** @param {unknown[]} yaListadas participaciones donde el jugador ya figura en la lista (también si fue dado de baja) */
export async function temporadasDeSusEquipos(jugadorId, yaListadas = []) {
  const [jugador, contratos] = await Promise.all([
    Jugador.findById(jugadorId).select('genero').lean(),
    JugadorEquipo.find({ jugador: jugadorId, estado: 'aceptado' }).lean(),
  ]);
  if (!contratos.length) return [];

  const participaciones = await ParticipacionTemporada.find({
    equipo: { $in: contratos.map((c) => c.equipo) }, estado: 'activo', _id: { $nin: yaListadas },
  })
    .populate('equipo', 'nombre')
    .populate({ path: 'temporada', populate: { path: 'competencia', select: 'nombre modalidad categoria' } })
    .lean();

  return participaciones.flatMap(({ equipo, temporada }) => {
    const competencia = temporada?.competencia;
    if (!equipo || !competencia) return [];
    const finalizada = temporada.estado === 'finalizada';
    // Sin fecha de fin, una temporada terminada no sigue abierta: se toma la última vez que se tocó.
    const periodo = { desde: temporada.fechaInicio, hasta: temporada.fechaFin ?? (finalizada ? temporada.updatedAt : null) };
    const contrato = contratos.find((c) => String(c.equipo) === String(equipo._id)
      // Un contrato sin fecha de inicio cuenta desde que se cargó: no le inventa temporadas viejas.
      && seSolapan({ desde: c.desde ?? c.fechaAceptacion ?? c.createdAt, hasta: c.hasta }, periodo)
      && (c.rol === 'entrenador' || jugadorElegiblePorCategoria(competencia.categoria, jugador?.genero)));
    if (!contrato) return [];
    return [{
      id: temporada._id,
      nombre: temporada.nombre,
      descripcion: temporada.descripcion,
      fechaInicio: temporada.fechaInicio,
      fechaFin: temporada.fechaFin,
      finalizada,
      enLista: false,
      competencia: { id: competencia._id, nombre: competencia.nombre, modalidad: competencia.modalidad, categoria: competencia.categoria },
      equipo: { id: equipo._id, nombre: equipo.nombre },
      estado: 'aceptado',
      rol: contrato.rol,
    }];
  });
}
