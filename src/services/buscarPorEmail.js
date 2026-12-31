// services/buscarPorEmail.js
//
// Los celulares ponen mayúscula al empezar a escribir y el email se guarda tal como se escribió:
// "Ana@mail.com" y "ana@mail.com" son la misma cuenta. Primero el email exacto; si no está, sin
// mirar mayúsculas, y sólo si hay una única cuenta (hay emails viejos que podrían repetirse).
import Usuario from '../models/Usuario.js';

const escapar = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** @returns {Promise<string|null>} el _id de la cuenta */
export async function idPorEmail(email, filtro = {}) {
  const limpio = String(email ?? '').trim();
  if (!limpio) return null;
  const exacta = await Usuario.findOne({ ...filtro, email: limpio }).select('_id').lean();
  if (exacta) return exacta._id;
  const parecidas = await Usuario.find({ ...filtro, email: new RegExp(`^${escapar(limpio)}$`, 'i') }).select('_id').limit(2).lean();
  return parecidas.length === 1 ? parecidas[0]._id : null;
}

/** El documento de la cuenta con ese email, o null. */
export async function usuarioPorEmail(email, { filtro, select } = {}) {
  const id = await idPorEmail(email, filtro);
  if (!id) return null;
  const consulta = Usuario.findById(id);
  return select ? consulta.select(select) : consulta;
}

/** ¿Ya hay alguna cuenta con ese email, escrito como sea? */
export const emailEnUso = async (email) =>
  Boolean(await Usuario.exists({ email: new RegExp(`^${escapar(String(email).trim())}$`, 'i') }));
