// Un email que llega como objeto ({ "$ne": null }) entra como operador de Mongo en los
// `Usuario.findOne({ email })` de las rutas. sanitizarQuery sólo mira la query, así que el
// body se corta acá, una vez para todas. No normaliza mayúsculas a propósito: hay cuentas
// guardadas con el email tal como se escribió y dejarían de poder entrar.
export function emailTexto(req, res, next) {
  const email = req.body?.email;
  if (email !== undefined && email !== null && typeof email !== 'string') {
    return res.status(400).json({ error: 'Email inválido' });
  }
  return next();
}

export default emailTexto;
