// services/interaccionTvService.js
//
// Reproducciones y me gusta de los videos de Overtime TV.
// Una reproducción = 30 segundos vistos (los mide el cliente), una vez por persona, video y día.
// Suma igual on demand que en la programación de un canal: la idea de la TV es dejarla prendida.

import Video from '../models/Video/Video.js';
import Usuario from '../models/Usuario.js';
import { ReproduccionesTv, VistaTv, MeGustaTv } from '../models/Video/InteraccionVideoTv.js';

export const RX_NAVEGADOR = /^[\w-]{16,64}$/;

const falla = (status, message) => Object.assign(new Error(message), { status });
const esDuplicado = (err) => err?.code === 11000;
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });

/** ¿`id` es algo que se ve en la TV? (id de partido con video, o de video suelto). */
export const esItemDeTv = async (id) =>
  Boolean(await Video.exists({ enTv: true, $or: [{ partido: id }, { _id: id, partido: null }] }));

const exigirItem = async (id) => {
  if (!(await esItemDeTv(id))) throw falla(404, 'Ese video no está en la TV');
};

/** → { [item]: { vistas, meGusta } }, sólo de los que tienen algo. */
export async function estadisticas() {
  const [vistas, gustas] = await Promise.all([
    ReproduccionesTv.find().lean(),
    MeGustaTv.aggregate([{ $group: { _id: '$item', n: { $sum: 1 } } }]),
  ]);
  const salida = {};
  const de = (id) => (salida[String(id)] ??= { vistas: 0, meGusta: 0 });
  for (const v of vistas) de(v.item).vistas = v.total;
  for (const g of gustas) de(g._id).meGusta = g.n;
  return salida;
}

/** Suma una reproducción → true, o false si esta persona ya había contado hoy. */
export async function sumarVista({ item, uid = null, navegador }) {
  if (!uid && !(typeof navegador === 'string' && RX_NAVEGADOR.test(navegador))) throw falla(400, 'Falta el navegador');
  await exigirItem(item);
  try {
    await VistaTv.create({ item, persona: uid ? `u:${uid}` : `n:${navegador}`, dia: hoy() });
  } catch (err) {
    if (esDuplicado(err)) return false;
    throw err;
  }
  const sumar = () => ReproduccionesTv.updateOne({ item }, { $inc: { total: 1 } }, { upsert: true });
  // Dos primeras vistas a la vez: una pierde la carrera del upsert y al reintentar ya existe.
  await sumar().catch((err) => { if (esDuplicado(err)) return sumar(); throw err; });
  return true;
}

/** Items que le gustaron a la cuenta, del más nuevo al más viejo. */
export const misMeGusta = async (uid) =>
  (await MeGustaTv.find({ usuario: uid }).sort({ createdAt: -1, _id: -1 }).select('item').lean()).map((m) => String(m.item));

/** Pone o saca el me gusta. Repetirlo no cambia nada. → { gusta, meGusta: total } */
export async function marcarMeGusta({ item, uid, gusta }) {
  if (gusta) {
    if (!(await Usuario.exists({ _id: uid }))) throw falla(401, 'Tu cuenta ya no existe');
    await exigirItem(item);
    await MeGustaTv.create({ item, usuario: uid }).catch((err) => { if (!esDuplicado(err)) throw err; });
  } else {
    await MeGustaTv.deleteOne({ item, usuario: uid });
  }
  return { gusta, meGusta: await MeGustaTv.countDocuments({ item }) };
}
