import express from 'express';
import mongoose from 'mongoose';
import Feedback from '../models/Feedback.js';
import Usuario from '../models/Usuario.js';
import verificarToken from '../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../middleware/cargarRolDesdeBD.js';
import { soloAdmin } from '../middleware/soloAdmin.js';
import { verifyAccessToken } from '../utils/jwt.js';

const router = express.Router();

// POST /api/feedback — público. Si viene un token VÁLIDO, el autor sale de él
// (antes se decodificaba el JWT sin verificar la firma, así que el autor era falsificable).
router.post('/', async (req, res) => {
  try {
    const { message, tipo, page } = req.body || {};
    if (!message?.trim()) return res.status(400).json({ error: 'El mensaje es requerido' });

    let userUid;
    let userName;
    const token = req.headers.authorization?.split('Bearer ')[1];
    if (token) {
      try {
        const decoded = verifyAccessToken(token);
        userUid = decoded.sub;
        const usuario = await Usuario.findById(decoded.sub).select('nombre').lean();
        userName = usuario?.nombre;
      } catch {
        // Token inválido o vencido: se guarda como anónimo.
      }
    }

    await Feedback.create({ message: message.trim(), tipo, page, userUid, userName });
    res.status(201).json({ ok: true });
  } catch (error) {
    console.error('Error guardando feedback:', error);
    res.status(500).json({ error: 'No se pudo guardar el feedback' });
  }
});

// GET /api/feedback — solo admin global
router.get('/', verificarToken, cargarRolDesdeBD, soloAdmin, async (req, res) => {
  try {
    const { tipo, page = 1, limit = 25 } = req.query;
    const filter = {};
    if (tipo && tipo !== 'all') filter.tipo = String(tipo);

    const lim = Math.min(Math.max(Number(limit) || 25, 1), 200);
    const pag = Math.max(Number(page) || 1, 1);
    const [items, total, counts] = await Promise.all([
      Feedback.find(filter).sort({ createdAt: -1 }).skip((pag - 1) * lim).limit(lim).lean(),
      Feedback.countDocuments(filter),
      Feedback.aggregate([{ $group: { _id: '$tipo', count: { $sum: 1 } } }]),
    ]);

    res.json({
      items,
      total,
      page: pag,
      pages: Math.ceil(total / lim),
      counts: Object.fromEntries(counts.map(c => [c._id, c.count])),
    });
  } catch (error) {
    console.error('Error listando feedback:', error);
    res.status(500).json({ error: 'No se pudo listar el feedback' });
  }
});

// DELETE /api/feedback/:id — solo admin global
router.delete('/:id', verificarToken, cargarRolDesdeBD, soloAdmin, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'ID inválido' });
    await Feedback.findByIdAndDelete(req.params.id);
    res.json({ ok: true });
  } catch (error) {
    console.error('Error borrando feedback:', error);
    res.status(500).json({ error: 'No se pudo borrar el feedback' });
  }
});

export default router;
