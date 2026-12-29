/**
 * Frontends que pueden hablar con la API. Lo usa el CORS de server.js y también mailService, para
 * mandar los links de los mails (reset de contraseña, verificación) a la app desde la que se
 * pidieron y no siempre a la misma.
 */
export const origenesPermitidos = [
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:3002',
  'http://localhost:3003',
  'http://localhost:3004',
  'http://localhost:3005',
  'https://overtime-public.vercel.app',
  'https://overtime-manager.vercel.app',
  'https://overtime-dt.vercel.app',
  'https://overtime-admin.vercel.app',
  'https://overtime-organizaciones.vercel.app',
  'https://overtime-dodgeball.vercel.app', // legacy
  'https://overtime-ddyl.onrender.com', // el propio backend
  'https://overtime-partido.vercel.app',
  // Dominio propio (Public va en la raíz)
  'https://overtimedodgeball.com',
  'https://www.overtimedodgeball.com',
  'https://manager.overtimedodgeball.com',
  'https://dt.overtimedodgeball.com',
  'https://organizaciones.overtimedodgeball.com',
  'https://partido.overtimedodgeball.com',
  'https://admin.overtimedodgeball.com',
];

const sinBarraFinal = (o) => String(o || '').trim().replace(/\/+$/, '');

export const DOMINIO = 'overtimedodgeball.com';

/** Sólo las apps publicadas en el dominio propio (ni localhost ni las direcciones de Vercel). */
export const esDominioPropio = (origin) => {
  const o = sinBarraFinal(origin);
  return origenesPermitidos.includes(o) && (o === `https://${DOMINIO}` || o.endsWith(`.${DOMINIO}`));
};

export const esOrigenPermitido = (origin) => {
  const o = sinBarraFinal(origin);
  if (!o) return false;
  if (o.startsWith('http://localhost:') || o.startsWith('https://localhost:')) return true;
  return origenesPermitidos.includes(o);
};

const APP_POR_HOST = {
  'overtimedodgeball.com': 'public',
  'www.overtimedodgeball.com': 'public',
  'overtime-public.vercel.app': 'public',
  'manager.overtimedodgeball.com': 'manager',
  'overtime-manager.vercel.app': 'manager',
  'dt.overtimedodgeball.com': 'dt',
  'overtime-dt.vercel.app': 'dt',
  'organizaciones.overtimedodgeball.com': 'organizaciones',
  'overtime-organizaciones.vercel.app': 'organizaciones',
  'partido.overtimedodgeball.com': 'partido',
  'overtime-partido.vercel.app': 'partido',
  'admin.overtimedodgeball.com': 'admin',
  'overtime-admin.vercel.app': 'admin',
};

export const APPS = [...new Set(Object.values(APP_POR_HOST))];

/**
 * Desde qué app llega un pedido, o null (localhost, Postman, desconocido). Las apps que pasan por el
 * rewrite `/api` de Vercel hacen GET del mismo origen, que no llevan Origin: ahí queda el Referer.
 */
export const appDelPedido = (req) => {
  try {
    return APP_POR_HOST[new URL(req.headers.origin || req.headers.referer).hostname] ?? null;
  } catch {
    return null;
  }
};
