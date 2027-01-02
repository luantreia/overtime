import express from 'express';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import PedidoJugar, { ESTADOS_PEDIDO, EXPERIENCIAS, ORIGENES } from '../models/PedidoJugar.js';
import Sede from '../models/Sede/Sede.js';
import Usuario from '../models/Usuario.js';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import { soloAdmin } from '../middleware/soloAdmin.js';
import { validarObjectId } from '../middleware/validacionObjectId.js';
import { enviarMailPedidoJugar } from '../services/mailService.js';
import { actividadParaIr } from '../services/actividadParaIrService.js';
import { avisarSinBloquear } from '../services/notificacionService.js';

/** Pedidos de "Quiero jugar". Se monta en /api/pedidos-jugar. */
const router = express.Router();
const admin = [verificarToken, cargarRolDesdeBD, soloAdmin];
const UN_DIA = 24 * 60 * 60 * 1000;

// Holgado: en un torneo muchos comparten el wifi.
const limite = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Ya recibimos varios pedidos desde esta conexión. Probá de nuevo en una hora.' },
});

const manejar = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    console.error('[pedidos-jugar]', error);
    res.status(500).json({ error: 'No pudimos procesar el pedido. Probá de nuevo.' });
  }
};

/** Una línea, sin saltos: el nombre y la zona van al asunto y al texto del mail. */
const linea = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

/**
 * El embudo de los pedidos hechos desde `desde` (o de todos). Cada etapa incluye a las siguientes:
 * quien volvió también vino, y quien vino también fue contactado.
 */
async function embudo(desde) {
  const si = (condicion) => ({ $sum: { $cond: [condicion, 1, 0] } });
  const [r] = await PedidoJugar.aggregate([
    { $match: desde ? { createdAt: { $gte: desde } } : {} },
    { $group: {
      _id: null,
      pedidos: { $sum: 1 },
      contactados: si({ $ne: ['$estado', 'nuevo'] }),
      vinieron: si({ $in: ['$estado', ['vino', 'volvio']] }),
      volvieron: si({ $eq: ['$estado', 'volvio'] }),
      porAmigo: si({ $eq: ['$origen', 'amigo'] }),
      conOrigen: si({ $in: ['$origen', ORIGENES] }),
    } },
    { $project: { _id: 0 } },
  ]);
  return r ?? { pedidos: 0, contactados: 0, vinieron: 0, volvieron: 0, porAmigo: 0, conOrigen: 0 };
}

async function avisar(pedido, sede) {
  const fijo = process.env.PEDIDOS_JUGAR_MAIL?.trim();
  const para = fijo ? [fijo] : (await Usuario.find({ rol: 'admin' }).select('email').lean()).map((u) => u.email);
  await Promise.all(para.map((to) => enviarMailPedidoJugar({ to, nombre: pedido.nombre, zona: pedido.zona, sede, actividad: pedido.actividad })));
}

// GET /api/pedidos-jugar/actividad/:id?dia= — público: a qué va a ir, antes de dejar sus datos
router.get('/actividad/:id', manejar(async (req, res) => {
  const a = await actividadParaIr(req.params.id, req.query.dia);
  if (!a) return res.status(404).json({ error: 'Esa actividad ya no está disponible' });
  res.json(a);
}));

// POST /api/pedidos-jugar — público, sin cuenta
router.post('/', limite, manejar(async (req, res) => {
  const b = req.body || {};
  // Campo trampa: las personas no lo ven. Al bot se le responde igual que a todos.
  if (b.sitio) return res.status(201).json({ ok: true });

  const datos = { nombre: linea(b.nombre), telefono: linea(b.telefono), zona: linea(b.zona), dias: linea(b.dias), experiencia: b.experiencia, origen: ORIGENES.includes(b.origen) ? b.origen : '' };
  const rechazar = (error) => res.status(400).json({ error });
  if (!datos.nombre || datos.nombre.length > 80) return rechazar('Escribí tu nombre');
  const digitos = datos.telefono.replace(/\D/g, '');
  if (!/^[\d\s()+.-]{1,30}$/.test(datos.telefono) || digitos.length < 8 || digitos.length > 15) return rechazar('Revisá el número de WhatsApp');
  if ((!datos.zona && !b.actividad) || datos.zona.length > 120) return rechazar('Escribí tu barrio o ciudad');
  if (!EXPERIENCIAS.includes(datos.experiencia)) return rechazar('Contanos si ya jugaste');
  if (datos.dias.length > 200) return rechazar('Los días son demasiado largos (máximo 200 caracteres)');

  let elegida = null;
  if (b.actividad) {
    elegida = await actividadParaIr(b.actividad.id, b.actividad.dia);
    // Otra fecha que la que vio en pantalla no se le cambia sin avisar.
    if (!elegida || elegida.dia !== b.actividad.dia) return res.status(409).json({ error: 'Esa fecha ya no está disponible. Volvé al calendario y elegí otra.' });
  }
  datos.actividad = elegida && { id: elegida.id, nombre: elegida.nombre, dia: elegida.dia, horaInicio: elegida.horaInicio, organiza: elegida.organiza };

  const sede = elegida ? elegida.sede : typeof b.sede === 'string' && mongoose.isObjectIdOrHexString(b.sede)
    ? await Sede.findById(b.sede).select('nombre').lean() : null;
  datos.sede = sede?._id ?? null;
  datos.telefono = (datos.telefono.startsWith('+') ? '+' : '') + digitos;

  // Si lo manda dos veces, se actualiza el que ya estaba y no se avisa de nuevo. Otra actividad es otro pedido.
  const repetido = await PedidoJugar.findOneAndUpdate(
    { telefono: datos.telefono, estado: 'nuevo', createdAt: { $gte: new Date(Date.now() - UN_DIA) },
      ...(elegida ? { 'actividad.id': elegida.id, 'actividad.dia': elegida.dia } : { actividad: null }) },
    { $set: datos },
  );
  if (!repetido) {
    const pedido = await PedidoJugar.create(datos);
    avisarSinBloquear(() => avisar(pedido, sede?.nombre));
  }
  res.status(201).json({ ok: true });
}));

// GET /api/pedidos-jugar?estado= — sólo admin. Los 200 más nuevos, cuántos hay en cada estado y el embudo
// de los últimos 30 días y de siempre.
router.get('/', admin, manejar(async (req, res) => {
  const { estado } = req.query;
  if (estado && !ESTADOS_PEDIDO.includes(estado)) return res.status(400).json({ error: 'Ese estado no existe' });
  const [items, conteo, mes, siempre] = await Promise.all([
    PedidoJugar.find(estado ? { estado } : {}).sort({ createdAt: -1 }).limit(200).populate('sede', 'nombre').lean(),
    PedidoJugar.aggregate([{ $group: { _id: '$estado', n: { $sum: 1 } } }]),
    embudo(new Date(Date.now() - 30 * UN_DIA)),
    embudo(),
  ]);
  res.set('Cache-Control', 'no-store');
  res.json({ items, conteo: Object.fromEntries(conteo.map((c) => [c._id, c.n])), embudo: { mes, siempre } });
}));

// PATCH /api/pedidos-jugar/:id — sólo admin: estado y nota
router.patch('/:id', validarObjectId, admin, manejar(async (req, res) => {
  const { estado, nota } = req.body || {};
  const cambios = {};
  if (estado !== undefined) {
    if (!ESTADOS_PEDIDO.includes(estado)) return res.status(400).json({ error: 'Ese estado no existe' });
    cambios.estado = estado;
  }
  if (nota !== undefined) {
    if (typeof nota !== 'string' || nota.trim().length > 500) return res.status(400).json({ error: 'La nota es demasiado larga (máximo 500 caracteres)' });
    cambios.nota = nota.trim();
  }
  const pedido = await PedidoJugar.findByIdAndUpdate(req.params.id, { $set: cambios }, { new: true }).populate('sede', 'nombre').lean();
  if (!pedido) return res.status(404).json({ error: 'No encontramos ese pedido' });
  res.json(pedido);
}));

// DELETE /api/pedidos-jugar/:id — sólo admin: spam, o alguien que pide que borremos sus datos
router.delete('/:id', validarObjectId, admin, manejar(async (req, res) => {
  await PedidoJugar.deleteOne({ _id: req.params.id });
  res.json({ ok: true });
}));

export default router;
