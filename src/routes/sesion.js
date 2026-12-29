// routes/sesion.js
import express from 'express';
import Usuario from '../models/Usuario.js';
import { esDominioPropio, DOMINIO } from '../config/origenesPermitidos.js';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../utils/jwt.js';
import { registrarUso } from '../services/usoService.js';

/**
 * Sesión compartida entre las apps de overtimedodgeball.com.
 *
 * El login sigue siendo el de siempre (`/api/auth/login`, tokens en cada app). Además, la app deja el
 * refresh token en una cookie de todo el dominio, y las demás la usan para entrar sin pedir la
 * contraseña. Sólo funciona a través de api.overtimedodgeball.com: desde onrender.com el navegador
 * descarta la cookie.
 *
 * No va bajo `/api/auth` a propósito: ahí el límite de intentos cuenta cada respuesta fallida, y esto
 * lo consulta cada app al abrir.
 */
const router = express.Router();

const COOKIE = 'overtime_sesion';
const DURACION_MS = 30 * 24 * 60 * 60 * 1000;
const opciones = {
  httpOnly: true, // ningún script de la página la puede leer
  secure: true,
  sameSite: 'lax',
  domain: DOMINIO,
  path: '/api/sesion', // no viaja en el resto de los pedidos
};

const leerCookie = (req) => {
  const par = String(req.headers.cookie || '').split(';').map((p) => p.trim()).find((p) => p.startsWith(`${COOKIE}=`));
  return par ? par.slice(COOKIE.length + 1) : null;
};

const usuarioDe = async (refreshToken) => {
  let decoded;
  try {
    decoded = verifyRefreshToken(refreshToken);
  } catch {
    return null; // vencido o adulterado; un error de la base, en cambio, sigue de largo y da 500
  }
  if (decoded?.type !== 'refresh') return null;
  return Usuario.findById(decoded.sub).lean();
};

// La cookie viaja sola, así que sólo se atiende a nuestras apps: otro sitio no puede abrir, leer ni
// cerrar la sesión de nadie.
router.use((req, res, next) => {
  if (!esDominioPropio(req.headers.origin)) return res.status(403).json({ error: 'Origen no permitido' });
  res.set('Cache-Control', 'no-store');
  return next();
});

/**
 * @swagger
 * /api/sesion:
 *   post:
 *     summary: Abre o recupera la sesión compartida entre las apps
 *     description: Con refreshToken la abre (después del login). Sin él, devuelve la que haya en la cookie, o sesion null.
 *     tags: [Auth]
 *     responses:
 *       200:
 *         description: La sesión, o null si no hay
 *       401:
 *         description: refreshToken inválido
 *       403:
 *         description: Origen no permitido
 *   delete:
 *     summary: Cierra la sesión compartida
 *     tags: [Auth]
 *     responses:
 *       204:
 *         description: Sesión cerrada
 */
router.post('/', async (req, res) => {
  try {
    const { refreshToken } = req.body || {};
    if (refreshToken !== undefined && typeof refreshToken !== 'string') {
      return res.status(400).json({ error: 'refreshToken inválido' });
    }

    const origen = refreshToken || leerCookie(req);
    const user = origen ? await usuarioDe(origen) : null;
    if (!user) {
      if (refreshToken) return res.status(401).json({ error: 'refreshToken inválido' });
      if (origen) res.clearCookie(COOKIE, opciones);
      return res.json({ sesion: null });
    }

    registrarUso(req, user._id); // las apps pasan por acá al abrirse y al volver a ellas
    const nuevo = signRefreshToken(user);
    res.cookie(COOKIE, nuevo, { ...opciones, maxAge: DURACION_MS });
    return res.json({
      sesion: {
        user: {
          id: user._id,
          email: user.email,
          nombre: user.nombre,
          rol: user.rol,
          emailVerificado: Boolean(user.emailVerificado),
        },
        accessToken: signAccessToken(user),
        refreshToken: nuevo,
      },
    });
  } catch (err) {
    console.error('Error en sesión compartida:', err);
    return res.status(500).json({ error: 'No se pudo recuperar la sesión' });
  }
});

router.delete('/', (_req, res) => {
  res.clearCookie(COOKIE, opciones);
  return res.status(204).end();
});

export default router;
