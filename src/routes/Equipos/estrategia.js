import express from 'express';
import mongoose from 'mongoose';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import { requireTeamPermission } from '../../middleware/requireTeamPermission.js';
import Ejercicio from '../../models/Equipo/Ejercicio.js';
import Formacion from '../../models/Equipo/Formacion.js';
import NotasRival from '../../models/Equipo/NotasRival.js';
import { obtenerFilasAnaliticas } from '../../services/filasAnaliticasService.js';
import { plantelVigenteEn } from '../../services/plantelService.js';

const router = express.Router();
const JUGADORES_EN_CANCHA = 6;
const esId = (v) => mongoose.Types.ObjectId.isValid(String(v ?? ''));

/** Biblioteca de ejercicios, formaciones y notas del rival. Todo privado del staff. */
const permiso = (permission, Modelo) => [
  ...(Modelo ? [validarObjectId] : []),
  verificarToken,
  cargarRolDesdeBD,
  requireTeamPermission({
    permission,
    resolveEquipoId: async (req) =>
      Modelo ? String((await Modelo.findById(req.params.id).select('equipo').lean())?.equipo ?? '') : req.query?.equipo ?? req.body?.equipo,
    missingMessage: Modelo ? 'No encontrado' : 'Se requiere el parámetro equipo',
  }),
];
const ruta = (fn) => async (req, res) => {
  try {
    return await fn(req, res);
  } catch (error) {
    if (error.name === 'ValidationError' || error.name === 'CastError') return res.status(400).json({ error: 'Hay datos inválidos' });
    console.error('Error en estrategia:', error);
    return res.status(500).json({ error: 'No se pudo completar la acción' });
  }
};
const tomar = (body, campos) => Object.fromEntries(campos.filter((c) => body?.[c] !== undefined).map((c) => [c, body[c]]));

/**
 * @swagger
 * /api/estrategia/ejercicios:
 *   get:
 *     summary: Biblioteca de ejercicios del equipo
 *     tags: [Estrategia]
 *     security: [{ bearerAuth: [] }]
 */
router.get('/ejercicios', permiso('players.view_private'), ruta(async (req, res) =>
  res.json({ ejercicios: await Ejercicio.find({ equipo: req.equipoIdPermisos }).sort({ nombre: 1 }).lean() })));

const CAMPOS_EJERCICIO = ['nombre', 'objetivo', 'minutos', 'descripcion', 'activo'];
router.post('/ejercicios', permiso('trainings.manage'), ruta(async (req, res) =>
  res.status(201).json(await Ejercicio.create({ ...tomar(req.body, CAMPOS_EJERCICIO), equipo: req.equipoIdPermisos, creadoPor: req.user.uid }))));
router.put('/ejercicios/:id', permiso('trainings.manage', Ejercicio), ruta(async (req, res) =>
  res.json(await Ejercicio.findByIdAndUpdate(req.params.id, { $set: tomar(req.body, CAMPOS_EJERCICIO) }, { new: true, runValidators: true }).lean())));

/**
 * Sets en los que estuvieron todos los de la formación, y cómo salieron.
 * Se cuenta sobre los jugadores con estadísticas cargadas en ese set, que es lo que se sabe.
 */
export const historialDeFormacion = (jugadores, filas) => {
  const sets = new Map();
  for (const f of filas) {
    if (f.numeroSet === null || !f.jugadorId) continue;
    const clave = `${f.partidoId}|${f.numeroSet}`;
    const s = sets.get(clave) ?? { resultado: f.resultadoSet, jugadores: new Set() };
    s.jugadores.add(String(f.jugadorId));
    sets.set(clave, s);
  }
  const juntos = [...sets.values()].filter((s) => s.resultado !== 'sin definir' && jugadores.every((j) => s.jugadores.has(String(j))));
  return { sets: juntos.length, ganados: juntos.filter((s) => s.resultado === 'ganado').length };
};

/** El cuerpo ya validado, o `null` si respondió un error. */
const datosFormacion = async (req, res) => {
  const jugadores = [...new Set((Array.isArray(req.body.jugadores) ? req.body.jugadores : []).map(String))];
  const plantel = await plantelVigenteEn(req.equipoIdPermisos, new Date());
  if (jugadores.length !== JUGADORES_EN_CANCHA || jugadores.some((j) => !plantel.includes(j))) {
    res.status(400).json({ error: 'Una formación lleva 6 jugadores del plantel' });
    return null;
  }
  return { ...tomar(req.body, ['nombre', 'notas']), jugadores };
};

/**
 * @swagger
 * /api/estrategia/formaciones:
 *   get:
 *     summary: Formaciones del equipo con sus sets jugados y ganados
 *     tags: [Estrategia]
 *     security: [{ bearerAuth: [] }]
 */
router.get('/formaciones', permiso('players.view_private'), ruta(async (req, res) => {
  const formaciones = await Formacion.find({ equipo: req.equipoIdPermisos }).sort({ nombre: 1 }).populate('jugadores', 'nombre apellido alias').lean();
  const filas = formaciones.length ? await obtenerFilasAnaliticas(req.equipoIdPermisos) : [];
  return res.json({
    formaciones: formaciones.map((f) => ({
      _id: String(f._id),
      nombre: f.nombre,
      notas: f.notas,
      jugadores: f.jugadores.map((j) => ({
        jugadorId: String(j._id),
        jugador: j.alias || [j.nombre, j.apellido].filter(Boolean).join(' ').trim() || 'Jugador',
      })),
      historial: historialDeFormacion(f.jugadores.map((j) => j._id), filas),
    })),
  });
}));
router.post('/formaciones', permiso('lineup.manage'), ruta(async (req, res) => {
  const datos = await datosFormacion(req, res);
  if (!datos) return undefined;
  const f = await Formacion.create({ ...datos, equipo: req.equipoIdPermisos, creadoPor: req.user.uid });
  return res.status(201).json({ _id: String(f._id) });
}));
router.put('/formaciones/:id', permiso('lineup.manage', Formacion), ruta(async (req, res) => {
  const datos = await datosFormacion(req, res);
  if (!datos) return undefined;
  await Formacion.updateOne({ _id: req.params.id }, { $set: datos }, { runValidators: true });
  return res.json({ _id: req.params.id });
}));
router.delete('/formaciones/:id', permiso('lineup.manage', Formacion), ruta(async (req, res) => {
  await Formacion.deleteOne({ _id: req.params.id });
  return res.status(204).send();
}));

/**
 * @swagger
 * /api/estrategia/rival:
 *   put:
 *     summary: Guarda las notas del staff sobre un rival
 *     tags: [Estrategia]
 *     security: [{ bearerAuth: [] }]
 */
router.put('/rival', permiso('lineup.manage'), ruta(async (req, res) => {
  if (!esId(req.body.rival)) return res.status(400).json({ error: 'Rival inválido' });
  await NotasRival.updateOne(
    { equipo: req.equipoIdPermisos, rival: req.body.rival },
    { $set: tomar(req.body, ['jugadorPeligroso', 'openingRush', 'estilo', 'notas']) },
    { upsert: true, runValidators: true }
  );
  return res.json({ ok: true });
}));

export default router;
