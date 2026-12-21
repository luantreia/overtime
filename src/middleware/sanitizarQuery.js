// Defensa en profundidad: rechaza query strings con operadores de Mongo ($ne, $where...)
// o claves con punto. Express 5 usa el parser "simple" por defecto, así que hoy
// `?estado[$ne]=x` llega como clave literal; este middleware evita que un cambio de
// parser (app.set('query parser', 'extended')) abra inyección por query.

function esClavePeligrosa(clave) {
  return clave.startsWith('$') || clave.includes('.');
}

function contieneOperadores(valor) {
  if (valor === null || typeof valor !== 'object') return false;
  if (Array.isArray(valor)) return valor.some(contieneOperadores);
  return Object.keys(valor).some(
    (k) => esClavePeligrosa(k) || contieneOperadores(valor[k])
  );
}

export function sanitizarQuery(req, res, next) {
  const query = req.query || {};
  for (const clave of Object.keys(query)) {
    if (esClavePeligrosa(clave) || contieneOperadores(query[clave])) {
      return res.status(400).json({ error: 'Parámetro de consulta inválido' });
    }
  }
  next();
}

export default sanitizarQuery;
