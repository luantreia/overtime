// services/partidosAsignadosService.js
//
// Los partidos en los que alguien trabaja, con qué puede hacer en cada uno. Es la lista de entrada
// de Overtime-Partido: junta los que creó o administra, los de las competencias que gestiona y los
// que le asignaron (de a uno o por fase), más los de las ediciones que recibe su organización.
import Partido from '../models/Partido/Partido.js';
import Competencia from '../models/Competencia/Competencia.js';
import Organizacion from '../models/Organizacion.js';
import { PERMISOS_ANFITRIONA, temporadasQueReciben } from './anfitrionaService.js';
import Fase from '../models/Competencia/Fase.js';
import { getAsignacionesVigentes } from './matchPermissionService.js';
import { mergeMatchPermissions } from '../constants/matchPermissions.js';

const CAMPOS = 'nombrePartido _id fecha estado equipoLocal equipoVisitante competencia fase creadoPor administradores marcadorLocal marcadorVisitante modalidad categoria';
const DIAS_RECIENTES = 7;

const listar = (filtro) => Partido.find(filtro, CAMPOS)
  .populate('equipoLocal', 'nombre escudo')
  .populate('equipoVisitante', 'nombre escudo')
  .populate('competencia', 'nombre')
  .populate('fase', 'nombre')
  .sort({ fecha: -1 })
  .lean();

export async function partidosParaTrabajar({ uid, rol }) {
  if (rol === 'admin') {
    return (await listar({})).map((p) => ({ ...p, misPermisos: ['match.*'], misRoles: [] }));
  }

  const [asignaciones, organizaciones] = await Promise.all([
    getAsignacionesVigentes(uid),
    Organizacion.find({ $or: [{ creadoPor: uid }, { administradores: uid }] }).distinct('_id'),
  ]);
  const competencias = await Competencia.find({
    $or: [{ creadoPor: uid }, { administradores: uid }, { organizacion: { $in: organizaciones } }],
  }).distinct('_id');

  const recibidas = await temporadasQueReciben(organizaciones);
  const fasesRecibidas = recibidas.length ? await Fase.find({ temporada: { $in: recibidas.map((t) => t._id) } }).distinct('_id') : [];

  const idDe = (ref) => String(ref?._id || ref || '');
  const partidoIds = asignaciones.map((a) => idDe(a.partido)).filter(Boolean);
  const faseIds = asignaciones.map((a) => idDe(a.fase)).filter(Boolean);
  const reciente = new Date(Date.now() - DIAS_RECIENTES * 24 * 60 * 60 * 1000);

  const partidos = await listar({
    $or: [
      { creadoPor: uid },
      { administradores: uid },
      // Lo asignado sirve hasta que el partido termina.
      { _id: { $in: partidoIds }, estado: { $ne: 'finalizado' } },
      { fase: { $in: faseIds }, estado: { $ne: 'finalizado' } },
      // De una competencia que gestiona no hace falta la historia: lo que falta jugar y lo reciente.
      { $and: [{ $or: [{ competencia: { $in: competencias } }, { fase: { $in: fasesRecibidas } }] }], $or: [{ estado: { $nin: ['finalizado', 'cancelado'] } }, { fecha: { $gte: reciente } }] },
    ],
  });

  const gestionadas = new Set(competencias.map(String));
  const recibe = new Set(fasesRecibidas.map(String));
  return partidos.map((p) => {
    const gestiona = String(p.creadoPor || '') === uid
      || (p.administradores || []).some((a) => String(a) === uid)
      || gestionadas.has(idDe(p.competencia));
    const suyas = asignaciones.filter((a) => (a.partido && idDe(a.partido) === idDe(p)) || (a.fase && idDe(a.fase) === idDe(p.fase)));
    return {
      ...p,
      misRoles: [...new Set(suyas.map((a) => a.rol))],
      misPermisos: gestiona ? ['match.*'] : [...new Set([
        ...(recibe.has(idDe(p.fase)) ? PERMISOS_ANFITRIONA : []),
        ...suyas.flatMap((a) => mergeMatchPermissions(a.rol, a.permisos)),
      ])],
    };
  });
}
