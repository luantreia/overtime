import express from 'express';
import mongoose from 'mongoose';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { requireTeamPermission } from '../../middleware/requireTeamPermission.js';
import EstadoFisico from '../../models/Equipo/EstadoFisico.js';
import EvaluacionTecnica from '../../models/Equipo/EvaluacionTecnica.js';
import EtiquetasJugador from '../../models/Equipo/EtiquetasJugador.js';
import Jugador from '../../models/Jugador/Jugador.js';
import { plantelVigenteEn } from '../../services/plantelService.js';
import { aDia } from '../../utils/diaSuelto.js';

const router = express.Router();

/**
 * Lo que el staff anota de cada jugador: estado físico, evaluación técnica y etiquetas.
 * Se lee con `players.view_private` (el rol `jugador` no lo tiene) y se escribe con `trainings.manage`.
 */
const permiso = (permission) => [
  verificarToken,
  cargarRolDesdeBD,
  requireTeamPermission({
    permission,
    resolveEquipoId: (req) => req.query?.equipo ?? req.body?.equipo,
    missingMessage: 'Se requiere el parámetro equipo',
  }),
];

const FUNDAMENTOS = ['tiro', 'atrape', 'bloqueo', 'esquive', 'lectura'];
const NIVELES = EstadoFisico.schema.path('nivel').enumValues;
const ETIQUETAS = EtiquetasJugador.schema.path('etiquetas').caster.enumValues;

const nombreDe = (j) => j.alias || [j.nombre, j.apellido].filter(Boolean).join(' ').trim() || 'Jugador';
const dia = (fecha) => fecha.toISOString().slice(0, 10);
const texto = (v, largo) => (typeof v === 'string' ? v.trim().slice(0, largo) : '');

/** Responde el error y devuelve `null` si el jugador no está hoy en el plantel. */
const jugadorDelPlantel = async (req, res) => {
  const id = String(req.body?.jugador ?? '');
  if (mongoose.Types.ObjectId.isValid(id) && (await plantelVigenteEn(req.equipoIdPermisos, new Date())).includes(id)) return id;
  res.status(400).json({ error: 'Ese jugador no está en el plantel del equipo' });
  return null;
};

const fallo = (res, que) => (error) => {
  console.error(`Error ${que}:`, error);
  return res.status(500).json({ error: `Error ${que}` });
};

/**
 * @swagger
 * /api/seguimiento:
 *   get:
 *     summary: Plantel con estado físico vigente, etiquetas y evaluaciones técnicas (sólo staff)
 *     tags: [Seguimiento]
 *     security: [{ bearerAuth: [] }]
 */
router.get('/', permiso('players.view_private'), async (req, res) => {
  try {
    const equipo = req.equipoIdPermisos;
    const ids = await plantelVigenteEn(equipo, new Date());
    const filtro = { equipo, jugador: { $in: ids } };
    const [fichas, estados, evaluaciones, etiquetas] = await Promise.all([
      Jugador.find({ _id: { $in: ids } }).select('nombre apellido alias').lean(),
      EstadoFisico.find(filtro).sort({ fecha: 1 }).lean(),
      EvaluacionTecnica.find(filtro).sort({ fecha: 1 }).lean(),
      EtiquetasJugador.find(filtro).lean(),
    ]);

    // Vienen ordenados por fecha: el último que se escribe es el vigente.
    const estadoDe = new Map(estados.map((e) => [String(e.jugador), { nivel: e.nivel, nota: e.nota, fecha: dia(e.fecha) }]));
    const etiquetasDe = new Map(etiquetas.map((e) => [String(e.jugador), e.etiquetas]));
    const evaluacionesDe = new Map();
    for (const e of evaluaciones) {
      const lista = evaluacionesDe.get(String(e.jugador)) ?? [];
      lista.push({ fecha: dia(e.fecha), notas: e.notas, ...Object.fromEntries(FUNDAMENTOS.map((f) => [f, e[f] ?? null])) });
      evaluacionesDe.set(String(e.jugador), lista);
    }

    return res.json({
      jugadores: fichas
        .map((j) => {
          const id = String(j._id);
          return {
            jugadorId: id,
            jugador: nombreDe(j),
            estadoFisico: estadoDe.get(id) ?? null,
            etiquetas: etiquetasDe.get(id) ?? [],
            evaluaciones: evaluacionesDe.get(id) ?? [],
          };
        })
        .sort((a, b) => a.jugador.localeCompare(b.jugador, 'es')),
    });
  } catch (error) {
    return fallo(res, 'al cargar el seguimiento del plantel')(error);
  }
});

/**
 * @swagger
 * /api/seguimiento/estado-fisico:
 *   put:
 *     summary: Carga o corrige el semáforo de un jugador en un día
 *     tags: [Seguimiento]
 *     security: [{ bearerAuth: [] }]
 */
router.put('/estado-fisico', permiso('trainings.manage'), async (req, res) => {
  try {
    const { nivel, nota } = req.body;
    const fecha = aDia(req.body.fecha);
    if (!fecha) return res.status(400).json({ error: 'fecha debe tener el formato YYYY-MM-DD' });
    if (!NIVELES.includes(nivel)) return res.status(400).json({ error: 'El estado debe ser verde, amarillo o rojo' });
    const jugador = await jugadorDelPlantel(req, res);
    if (!jugador) return undefined;

    await EstadoFisico.updateOne(
      { equipo: req.equipoIdPermisos, jugador, fecha },
      { $set: { nivel, nota: texto(nota, 200), creadoPor: req.user.uid } },
      { upsert: true, runValidators: true }
    );
    return res.json({ ok: true });
  } catch (error) {
    return fallo(res, 'al guardar el estado físico')(error);
  }
});

/**
 * @swagger
 * /api/seguimiento/evaluacion:
 *   put:
 *     summary: Carga o corrige la evaluación técnica de un jugador en un día
 *     tags: [Seguimiento]
 *     security: [{ bearerAuth: [] }]
 */
router.put('/evaluacion', permiso('trainings.manage'), async (req, res) => {
  try {
    const fecha = aDia(req.body.fecha);
    if (!fecha) return res.status(400).json({ error: 'fecha debe tener el formato YYYY-MM-DD' });
    const puntajes = Object.fromEntries(FUNDAMENTOS.map((f) => [f, req.body[f] ?? null]));
    const cargados = Object.values(puntajes).filter((p) => p !== null);
    if (cargados.length === 0) return res.status(400).json({ error: 'Puntuá al menos un fundamento' });
    if (cargados.some((p) => !Number.isInteger(p) || p < 1 || p > 5)) {
      return res.status(400).json({ error: 'Los puntajes van de 1 a 5' });
    }
    const jugador = await jugadorDelPlantel(req, res);
    if (!jugador) return undefined;

    await EvaluacionTecnica.updateOne(
      { equipo: req.equipoIdPermisos, jugador, fecha },
      { $set: { ...puntajes, notas: texto(req.body.notas, 500), creadoPor: req.user.uid } },
      { upsert: true, runValidators: true }
    );
    return res.json({ ok: true });
  } catch (error) {
    return fallo(res, 'al guardar la evaluación')(error);
  }
});

/**
 * @swagger
 * /api/seguimiento/etiquetas:
 *   put:
 *     summary: Reemplaza las etiquetas de rol y fortalezas de un jugador
 *     tags: [Seguimiento]
 *     security: [{ bearerAuth: [] }]
 */
router.put('/etiquetas', permiso('trainings.manage'), async (req, res) => {
  try {
    const { etiquetas } = req.body;
    if (!Array.isArray(etiquetas) || etiquetas.some((e) => !ETIQUETAS.includes(e))) {
      return res.status(400).json({ error: 'Etiquetas inválidas' });
    }
    const jugador = await jugadorDelPlantel(req, res);
    if (!jugador) return undefined;

    await EtiquetasJugador.updateOne(
      { equipo: req.equipoIdPermisos, jugador },
      { $set: { etiquetas: [...new Set(etiquetas)] } },
      { upsert: true, runValidators: true }
    );
    return res.json({ ok: true });
  } catch (error) {
    return fallo(res, 'al guardar las etiquetas')(error);
  }
});

export default router;
