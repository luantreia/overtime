// authMiddleware.js
import { verifyAccessToken } from '../utils/jwt.js';
import { registrarUso } from '../services/usoService.js';

const verificarToken = async (req, res, next) => {
  const token = req.headers.authorization?.split('Bearer ')[1];
  if (!token) return res.status(401).json({ mensaje: 'Token requerido' });

  try {
    const decoded = verifyAccessToken(token);
    req.user = { id: decoded.sub, uid: decoded.sub, rol: decoded.rol, email: decoded.email, provider: 'local' };
    registrarUso(req, req.user.id);
    return next();
  } catch (error) {
    console.error('Token inválido:', error);
    return res.status(401).json({ error: 'Token inválido' });
  }
};

export default verificarToken;
