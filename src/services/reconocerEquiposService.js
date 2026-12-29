// services/reconocerEquiposService.js
import Equipo from '../models/Equipo/Equipo.js';

/**
 * Un equipo queda reconocido (`verificado`) cuando una liga lo acepta: no hace falta que lo valide
 * un admin de Overtime. `por` es quien lo aceptó del lado de la organización.
 */
export const reconocerEquipos = (equipoIds, por, session = null) =>
  Equipo.updateMany(
    { _id: { $in: equipoIds }, verificado: { $ne: true } },
    { $set: { verificado: true, verificadoPor: por, verificadoEn: new Date() } },
    { session },
  );
