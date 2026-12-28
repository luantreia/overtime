import express from 'express';
import mongoose from 'mongoose';
import Sede, { USOS_SEDE } from '../../models/Sede/Sede.js';
import Equipo from '../../models/Equipo/Equipo.js';
import Organizacion from '../../models/Organizacion.js';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import soloAdmin from '../../middleware/soloAdmin.js';
import { actividadPorSede, usoDeSede, usoDeSedes, unirSedes, textosSinVincular, vincularTexto } from '../../services/sedesService.js';

const router = express.Router();

const esId = (v) => mongoose.Types.ObjectId.isValid(String(v ?? ''));
const administraDoc = (doc, uid) =>
  !!doc && (String(doc.creadoPor) === String(uid) || (doc.administradores || []).some((a) => String(a) === String(uid)));

/**
 * ¿Puede este usuario administrar la sede? Admin de Overtime, admin de la sede, o admin del dueño
 * (la organización o el equipo dueño). La sede se autoadministra: no hace falta un admin global.
 */
async function puedeAdministrarSede(sede, uid, rol) {
  if (rol === 'admin') return true;
  if (administraDoc(sede, uid)) return true;
  if (sede.organizacion) {
    const org = await Organizacion.findById(sede.organizacion).select('administradores creadoPor').lean();
    if (administraDoc(org, uid)) return true;
  }
  if (sede.equipo) {
    const eq = await Equipo.findById(sede.equipo).select('administradores creadoPor').lean();
    if (administraDoc(eq, uid)) return true;
  }
  return false;
}

const POBLAR_SEDE = [
  { path: 'organizacion', select: 'nombre logo' },
  { path: 'equipo', select: 'nombre escudo' },
  { path: 'compartidaCon.equipo', select: 'nombre escudo' },
  { path: 'compartidaCon.organizacion', select: 'nombre logo' },
];

/**
 * GET /api/sedes/mias — sedes que el usuario puede administrar (propias, de sus equipos u
 * organizaciones) y sedes que les comparten a sus equipos u organizaciones.
 * Va antes de '/:id' para que 'mias' no se tome como id.
 */
router.get('/mias', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const uid = req.user.uid;
    const [equipos, orgs] = await Promise.all([
      Equipo.find({ $or: [{ creadoPor: uid }, { administradores: uid }] }).select('_id').lean(),
      Organizacion.find({ $or: [{ creadoPor: uid }, { administradores: uid }] }).select('_id').lean(),
    ]);
    const idsEq = equipos.map((e) => e._id);
    const idsOrg = orgs.map((o) => o._id);
    const [administradas, compartidas] = await Promise.all([
      Sede.find({
        $or: [{ creadoPor: uid }, { administradores: uid }, { equipo: { $in: idsEq } }, { organizacion: { $in: idsOrg } }],
      }).populate(POBLAR_SEDE).lean(),
      Sede.find({
        $or: [{ 'compartidaCon.equipo': { $in: idsEq } }, { 'compartidaCon.organizacion': { $in: idsOrg } }],
      }).populate(POBLAR_SEDE).lean(),
    ]);
    const idsAdmin = new Set(administradas.map((s) => String(s._id)));
    res.json({ administradas, compartidas: compartidas.filter((s) => !idsAdmin.has(String(s._id))) });
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener tus sedes' });
  }
});

const responderError = (res, error, mensaje) => {
  if (!error.status) console.error(mensaje, error);
  res.status(error.status || 500).json({ error: error.status ? error.message : mensaje });
};

/** GET /api/sedes/actividad — qué sedes tienen algo fijo, abierto (con horario) o cerrado. Sin sesión. Va antes de '/:id'. */
router.get('/actividad', async (req, res) => {
  try {
    res.json(await actividadPorSede());
  } catch (error) {
    responderError(res, error, 'Error al obtener la actividad de las sedes');
  }
});

/** GET /api/sedes/uso — cuántos partidos, actividades y entrenamientos tiene cada sede (admin de Overtime). */
router.get('/uso', verificarToken, cargarRolDesdeBD, soloAdmin, async (req, res) => {
  try {
    res.json(await usoDeSedes());
  } catch (error) {
    responderError(res, error, 'Error al contar el uso de las sedes');
  }
});

/** GET /api/sedes/textos-sin-vincular — sedes escritas a mano en partidos sin sede (admin de Overtime). */
router.get('/textos-sin-vincular', verificarToken, cargarRolDesdeBD, soloAdmin, async (req, res) => {
  try {
    res.json(await textosSinVincular());
  } catch (error) {
    responderError(res, error, 'Error al buscar partidos sin sede vinculada');
  }
});

/** POST /api/sedes/:id/vincular-texto — body { texto }: vincula los partidos sin sede con ese texto. */
router.post('/:id/vincular-texto', validarObjectId, verificarToken, cargarRolDesdeBD, soloAdmin, async (req, res) => {
  try {
    res.json(await vincularTexto(req.params.id, req.body?.texto));
  } catch (error) {
    responderError(res, error, 'Error al vincular los partidos');
  }
});

/** POST /api/sedes/:id/unir — body { destino }: pasa todo lo de esta sede al destino y la borra. */
router.post('/:id/unir', validarObjectId, verificarToken, cargarRolDesdeBD, soloAdmin, async (req, res) => {
  try {
    if (!esId(req.body?.destino)) return res.status(400).json({ error: 'Elegí la sede con la que querés unirla' });
    res.json(await unirSedes(req.params.id, req.body.destino));
  } catch (error) {
    responderError(res, error, 'Error al unir las sedes');
  }
});

/**
 * @swagger
 * tags:
 *   name: Sedes
 *   description: Gestión de sedes (predios/clubes con sus canchas)
 */

// Listar sedes
/**
 * @swagger
 * /api/sedes:
 *   get:
 *     summary: Lista sedes
 *     tags: [Sedes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: organizacion
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Lista de sedes
 *       500:
 *         description: Error al obtener sedes
 */
router.get('/', async (req, res) => {
  try {
    const filtro = {};
    if (req.query.organizacion) filtro.organizacion = req.query.organizacion;
    if (req.query.equipo) filtro.equipo = req.query.equipo;
    // ?usablePor=<equipoId>: sedes donde ese equipo puede jugar: propias o compartidas con él.
    // (Equipo no tiene campo de organización: el vínculo club→equipo se expresa compartiendo la sede.)
    if (esId(req.query.usablePor)) {
      filtro.$or = [{ equipo: req.query.usablePor }, { 'compartidaCon.equipo': req.query.usablePor }];
    }
    const sedes = await Sede.find(filtro).populate([{ path: 'organizacion', select: 'nombre logo' }, { path: 'equipo', select: 'nombre escudo' }]).lean();
    res.json(sedes);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener sedes' });
  }
});

// Obtener sede por ID
/**
 * @swagger
 * /api/sedes/{id}:
 *   get:
 *     summary: Obtiene una sede por ID
 *     tags: [Sedes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Sede obtenida
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Error al obtener sede
 */
router.get('/:id', validarObjectId, async (req, res) => {
  try {
    const sede = await Sede.findById(req.params.id).populate(POBLAR_SEDE).lean();
    if (!sede) return res.status(404).json({ error: 'Sede no encontrada' });
    // Los ids de usuarios administradores no se exponen en el endpoint público.
    const { administradores: _a, creadoPor: _c, ...publica } = sede;
    res.json({ ...publica, cantidadAdministradores: new Set([String(_c), ...(_a || []).map(String)]).size });
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener sede' });
  }
});

// Crear sede (solo admin global, por ahora)
/**
 * @swagger
 * /api/sedes:
 *   post:
 *     summary: Crea una nueva sede
 *     tags: [Sedes]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [nombre]
 *             properties:
 *               nombre:
 *                 type: string
 *               direccion:
 *                 type: string
 *               coordenadas:
 *                 type: object
 *                 properties:
 *                   lat:
 *                     type: number
 *                   lng:
 *                     type: number
 *               canchas:
 *                 type: array
 *                 items:
 *                   type: string
 *               organizacion:
 *                 type: string
 *                 format: ObjectId
 *     responses:
 *       201:
 *         description: Sede creada
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 */
router.post('/', verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const { nombre, direccion, coordenadas, canchas, organizacion, equipo } = req.body;
    if (!nombre) return res.status(400).json({ error: 'Falta el nombre de la sede' });

    // Además del admin de Overtime, puede crear una sede quien administra el equipo u organización
    // que va a ser su dueño (ej. un equipo sin club que carga su propia cancha).
    if (req.user.rol !== 'admin') {
      const duenio = equipo
        ? await Equipo.findById(equipo).select('administradores creadoPor').lean()
        : organizacion
          ? await Organizacion.findById(organizacion).select('administradores creadoPor').lean()
          : null;
      if (!administraDoc(duenio, req.user.uid)) {
        return res.status(403).json({ error: 'Para crear una sede tenés que administrar el equipo u organización dueño.' });
      }
    }

    const nuevaSede = new Sede({
      nombre,
      direccion,
      coordenadas,
      canchas,
      organizacion: equipo ? null : organizacion || null,
      equipo: equipo || null,
      creadoPor: req.user.uid,
      administradores: [req.user.uid],
    });

    const guardada = await nuevaSede.save();
    res.status(201).json(guardada);
  } catch (error) {
    res.status(400).json({ error: error.message || 'Error al crear sede' });
  }
});

// Actualizar sede (solo admin global, por ahora)
/**
 * @swagger
 * /api/sedes/{id}:
 *   put:
 *     summary: Actualiza una sede
 *     tags: [Sedes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Sede actualizada
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.put('/:id', validarObjectId, verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const sede = await Sede.findById(req.params.id);
    if (!sede) return res.status(404).json({ error: 'Sede no encontrada' });

    if (!(await puedeAdministrarSede(sede, req.user.uid, req.user.rol))) {
      return res.status(403).json({ error: 'No tenés permisos para modificar esta sede' });
    }

    // Los admins de la sede editan sus datos. El dueño cambia sólo con 'sede-reclamar' (o un admin
    // de Overtime), y lo compartido con PUT /:id/compartir.
    const editables = ['nombre', 'direccion', 'coordenadas', 'canchas'];
    if (req.user.rol === 'admin') editables.push('organizacion', 'equipo', 'administradores');
    for (const campo of editables) {
      if (campo in req.body) sede[campo] = req.body[campo];
    }
    const actualizada = await sede.save();
    res.json(actualizada);
  } catch (error) {
    res.status(400).json({ error: error.message || 'Error al actualizar sede' });
  }
});

/**
 * PUT /api/sedes/:id/compartir — define con qué equipos/organizaciones comparte el dueño la sede
 * y para qué usos. Body: { compartidaCon: [{ tipo, equipo? | organizacion?, usos: [...] }] }.
 * Reemplaza la lista entera. Sólo admins de la sede o del dueño (o de Overtime).
 */
router.put('/:id/compartir', validarObjectId, verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    const sede = await Sede.findById(req.params.id);
    if (!sede) return res.status(404).json({ error: 'Sede no encontrada' });
    if (!(await puedeAdministrarSede(sede, req.user.uid, req.user.rol))) {
      return res.status(403).json({ error: 'No tenés permisos para compartir esta sede' });
    }
    const entrada = Array.isArray(req.body?.compartidaCon) ? req.body.compartidaCon : null;
    if (!entrada) return res.status(400).json({ error: 'compartidaCon debe ser una lista' });

    const limpia = [];
    for (const c of entrada) {
      const tipo = c?.tipo;
      const ref = tipo === 'equipo' ? c.equipo : tipo === 'organizacion' ? c.organizacion : null;
      if (!ref || !esId(ref)) return res.status(400).json({ error: 'Cada entrada necesita tipo y un equipo u organización válido' });
      // No tiene sentido compartirla con su propio dueño.
      if (String(sede[tipo] ?? '') === String(ref)) continue;
      const usos = (Array.isArray(c.usos) ? c.usos : []).filter((u) => USOS_SEDE.includes(u));
      if (usos.length === 0) continue;
      limpia.push({ tipo, equipo: tipo === 'equipo' ? ref : null, organizacion: tipo === 'organizacion' ? ref : null, usos: [...new Set(usos)] });
    }
    sede.compartidaCon = limpia;
    await sede.save();
    const poblada = await Sede.findById(sede._id).populate(POBLAR_SEDE).lean();
    res.json(poblada);
  } catch (error) {
    res.status(400).json({ error: error.message || 'Error al compartir la sede' });
  }
});

// Eliminar sede (solo admin global, por ahora)
/**
 * @swagger
 * /api/sedes/{id}:
 *   delete:
 *     summary: Elimina una sede
 *     tags: [Sedes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: ObjectId
 *     responses:
 *       200:
 *         description: Sede eliminada
 *       403:
 *         $ref: '#/components/responses/ForbiddenError'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.delete('/:id', validarObjectId, verificarToken, cargarRolDesdeBD, async (req, res) => {
  try {
    if (req.user.rol !== 'admin') {
      return res.status(403).json({ error: 'No tenés permisos para eliminar sedes' });
    }

    const uso = await usoDeSede(req.params.id);
    if (Object.values(uso).some((n) => n > 0)) {
      return res.status(409).json({ error: 'La sede tiene partidos, actividades o entrenamientos. Unila con otra en vez de eliminarla.', uso });
    }

    const sede = await Sede.findByIdAndDelete(req.params.id);
    if (!sede) return res.status(404).json({ error: 'Sede no encontrada' });
    res.json({ mensaje: 'Sede eliminada' });
  } catch (error) {
    res.status(500).json({ error: 'Error al eliminar sede' });
  }
});

export default router;
