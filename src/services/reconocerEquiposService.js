// services/reconocerEquiposService.js
import Competencia from '../models/Competencia/Competencia.js';
import Temporada from '../models/Competencia/Temporada.js';
import Equipo from '../models/Equipo/Equipo.js';
import { esNueva } from './reconocimientoService.js';

/**
 * Un equipo queda reconocido (`verificado`) cuando lo acepta una liga de una organización
 * reconocida: no hace falta que lo valide un admin de Overtime. Una organización nueva no reconoce
 * a nadie. `por` es quien lo aceptó del lado de la organización.
 */
export async function reconocerEquipos({ equipos, por, temporada, session = null }) {
  const { competencia } = (await Temporada.findById(temporada).select('competencia').session(session).lean()) ?? {};
  const { organizacion } = (await Competencia.findById(competencia).select('organizacion').session(session).lean()) ?? {};
  if (organizacion && await esNueva(organizacion, session)) return;
  await Equipo.updateMany(
    { _id: { $in: equipos }, verificado: { $ne: true } },
    { $set: { verificado: true, verificadoPor: por, verificadoEn: new Date() } },
    { session },
  );
}
