// Sólo administrador global. Requiere que antes hayan corrido verificarToken y
// cargarRolDesdeBD (el rol sale de la BD, no del token).
export const soloAdmin = (req, res, next) => {
  if (req.user?.rol === 'admin') return next();
  return res.status(403).json({ error: 'Sólo un administrador global puede hacer esto' });
};

export default soloAdmin;
