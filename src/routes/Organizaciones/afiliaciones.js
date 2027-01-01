import express from 'express';
import mongoose from 'mongoose';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import { LADOS_AFILIACION } from '../../models/Organizacion/Afiliacion.js';
import { AfiliacionError, afiliadoA, cadena, elegirVisibilidad, paraGestionar, pedir, responder, sugerencias, terminar } from '../../services/afiliacionService.js';
import { cambiarGestion } from '../../services/gestionEquiposService.js';
import { agendaDeOrganizacion } from '../../services/agendaAfiliadosService.js';

const router = express.Router();

const manejar = (accion, status = 200) => async (req, res) => {
  try {
    res.status(status).json(await accion(req, { uid: req.user?.uid, rol: req.user?.rol }));
  } catch (error) {
    if (error instanceof AfiliacionError) return res.status(error.status).json({ message: error.message });
    console.error('[afiliaciones]', error);
    return res.status(500).json({ message: 'No pudimos completar la operación' });
  }
};
const idDe = (valor, que) => {
  if (typeof valor !== 'string' || !mongoose.isValidObjectId(valor)) throw new AfiliacionError(400, `Indicá ${que}`);
  return valor;
};
const ladoDe = (valor) => {
  if (!LADOS_AFILIACION.includes(valor)) throw new AfiliacionError(400, 'Indicá de qué lado pedís');
  return valor;
};
/** Exactamente uno: el equipo o la organización por la que se pregunta. */
const unoDe = (datos, a, b) => {
  if (!!datos?.[a] === !!datos?.[b]) throw new AfiliacionError(400, `Indicá ${a} u ${b}, uno solo`);
  return datos[a] ? { [a]: idDe(datos[a], a) } : { [b]: idDe(datos[b], b) };
};

/**
 * @swagger
 * tags:
 *   name: Afiliaciones
 *   description: Equipos y organizaciones que pertenecen a una organización
 */

/**
 * @swagger
 * /api/afiliaciones:
 *   get:
 *     summary: Afiliaciones activas de un equipo o de una organización, con las que hereda
 *     tags: [Afiliaciones]
 *     parameters:
 *       - { in: query, name: organizacion, schema: { type: string } }
 *       - { in: query, name: equipo, schema: { type: string } }
 *     responses:
 *       200: { description: "afiliadoA y, para una organización, equipos y organizaciones (via null = directo)" }
 */
router.get('/', manejar(async (req) => {
  const { equipo, organizacion } = unoDe(req.query, 'equipo', 'organizacion');
  if (equipo) return { afiliadoA: await afiliadoA({ equipo }) };
  const [arriba, abajo] = await Promise.all([afiliadoA({ afiliada: organizacion }), cadena(organizacion)]);
  return { afiliadoA: arriba, ...abajo };
}));

/**
 * @swagger
 * /api/afiliaciones/agenda:
 *   get:
 *     summary: Actividades públicas y sedes de una organización y de sus afiliados, con su origen
 *     tags: [Afiliaciones]
 *     parameters:
 *       - { in: query, name: organizacion, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: "semanales, eventos y sedes (de null = propia)" }
 */
router.get('/agenda', manejar(async (req) => {
  const agenda = await agendaDeOrganizacion(idDe(req.query.organizacion, 'la organización'));
  if (!agenda) throw new AfiliacionError(404, 'No encontramos la organización.');
  return agenda;
}));

router.use(verificarToken, cargarRolDesdeBD);

/**
 * @swagger
 * /api/afiliaciones/gestion:
 *   get:
 *     summary: Pedidos recibidos, enviados y afiliaciones activas, para quien administra
 *     tags: [Afiliaciones]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: organizacion, schema: { type: string } }
 *       - { in: query, name: equipo, schema: { type: string } }
 *     responses:
 *       200: { description: "recibidas, enviadas y activas" }
 *       403: { description: No administra ese lado }
 */
router.get('/gestion', manejar((req, quien) => paraGestionar({ ...unoDe(req.query, 'equipo', 'organizacion'), ...quien })));

/**
 * @swagger
 * /api/afiliaciones/sugerencias:
 *   get:
 *     summary: A quién invitar - equipos de sus ligas y las organizaciones a las que pertenecen
 *     tags: [Afiliaciones]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: organizacion, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: "relacion = equipos suyos en la liga (organización) o a quién pertenece (equipo)" }
 *       403: { description: No administra la organización }
 */
router.get('/sugerencias', manejar((req, quien) => sugerencias({ organizacion: idDe(req.query.organizacion, 'la organización'), ...quien })));

/**
 * @swagger
 * /api/afiliaciones:
 *   post:
 *     summary: Pide afiliarse (lado afiliado) o invita a afiliarse (lado organizacion)
 *     tags: [Afiliaciones]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [organizacion, lado]
 *             properties:
 *               organizacion: { type: string, description: La que recibe al afiliado }
 *               equipo: { type: string }
 *               afiliada: { type: string, description: La organización que se afilia }
 *               lado: { type: string, enum: [afiliado, organizacion] }
 *     responses:
 *       201: { description: Queda pendiente, o activa si el otro lado ya lo había pedido }
 *       409: { description: Ya existe o cierra un círculo }
 */
router.post('/', manejar((req, quien) => pedir({
  organizacion: idDe(req.body?.organizacion, 'la organización'),
  ...unoDe(req.body, 'equipo', 'afiliada'),
  lado: ladoDe(req.body?.lado),
  ...quien,
}).then((a) => ({ _id: a._id, estado: a.estado })), 201));

/**
 * @swagger
 * /api/afiliaciones/{id}/respuesta:
 *   post:
 *     summary: El otro lado acepta o rechaza el pedido
 *     tags: [Afiliaciones]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Respondido }
 *       409: { description: Ya no está pendiente o cierra un círculo }
 */
router.post('/:id/respuesta', validarObjectId, manejar(async (req, quien) => {
  if (typeof req.body?.acepta !== 'boolean') throw new AfiliacionError(400, 'Indicá si aceptás o no');
  const a = await responder({ id: req.params.id, acepta: req.body.acepta, ...quien });
  return { _id: a._id, estado: a.estado };
}));

/**
 * @swagger
 * /api/afiliaciones/{id}/fin:
 *   post:
 *     summary: Retira un pedido propio o corta una afiliación activa
 *     tags: [Afiliaciones]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Terminada. Las temporadas ya inscriptas siguen igual }
 *       409: { description: Ya había terminado }
 */
router.post('/:id/fin', validarObjectId, manejar(async (req, quien) => {
  const a = await terminar({ id: req.params.id, lado: ladoDe(req.body?.lado), ...quien });
  return { _id: a._id, estado: a.estado };
}));

/**
 * @swagger
 * /api/afiliaciones/{id}/visibilidad:
 *   put:
 *     summary: Un lado elige si por esta afiliación se muestran las actividades y las sedes
 *     tags: [Afiliaciones]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: "Guardado. Si cualquiera de los dos oculta, no se muestra" }
 *       409: { description: La afiliación ya terminó }
 */
router.put('/:id/visibilidad', validarObjectId, manejar(async (req, quien) => {
  const { actividades, sedes } = req.body?.oculta ?? {};
  if (typeof actividades !== 'boolean' || typeof sedes !== 'boolean') throw new AfiliacionError(400, 'Indicá qué querés ocultar');
  await elegirVisibilidad({ id: req.params.id, lado: ladoDe(req.body.lado), oculta: { actividades, sedes }, ...quien });
  return { ok: true };
}));

/**
 * @swagger
 * /api/afiliaciones/{id}/gestion:
 *   put:
 *     summary: El equipo deja (o deja de dejar) que la organización lo administre. La organización sólo puede soltarlo.
 *     tags: [Afiliaciones]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Guardado }
 *       409: { description: La afiliación terminó o ya lo administra otra organización }
 */
router.put('/:id/gestion', validarObjectId, manejar(async (req, quien) => {
  if (typeof req.body?.activa !== 'boolean') throw new AfiliacionError(400, 'Indicá si la organización administra el equipo');
  await cambiarGestion({ id: req.params.id, lado: ladoDe(req.body.lado), activa: req.body.activa, ...quien });
  return { ok: true };
}));

export default router;
