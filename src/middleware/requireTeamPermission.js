import { hasTeamPermission } from '../services/teamPermissionService.js';

/** `permission` puede ser una lista: alcanza con tener uno. */
export const requireTeamPermission = ({ permission, resolveEquipoId, missingMessage }) => {
  return async (req, res, next) => {
    try {
      const equipoId = await resolveEquipoId(req);
      if (!equipoId) {
        return res.status(400).json({ error: missingMessage || 'No se pudo resolver el equipo para validar permisos' });
      }

      let allowed = false;
      for (const uno of [].concat(permission)) {
        allowed = await hasTeamPermission({ equipoId, usuarioId: req.user?.uid, rolGlobal: req.user?.rol, permission: uno });
        if (allowed) break;
      }

      if (!allowed) {
        return res.status(403).json({ error: 'No tienes permisos suficientes para esta acción en el equipo' });
      }

      req.equipoIdPermisos = equipoId;
      return next();
    } catch (error) {
      console.error('Error validando permisos de equipo:', error);
      return res.status(500).json({ error: 'Error interno validando permisos de equipo' });
    }
  };
};
