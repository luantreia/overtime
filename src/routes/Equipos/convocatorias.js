import express from 'express';
import mongoose from 'mongoose';
import verificarToken from '../../middleware/authMiddleware.js';
import { cargarRolDesdeBD } from '../../middleware/cargarRolDesdeBD.js';
import { validarObjectId } from '../../middleware/validacionObjectId.js';
import { requireTeamPermission } from '../../middleware/requireTeamPermission.js';
import Convocatoria from '../../models/Equipo/Convocatoria.js';
import NotasRival from '../../models/Equipo/NotasRival.js';
import EstadoFisico from '../../models/Equipo/EstadoFisico.js';
import EtiquetasJugador from '../../models/Equipo/EtiquetasJugador.js';
import Entrenamiento from '../../models/Equipo/Entrenamiento.js';
import AsistenciaEntrenamiento from '../../models/Equipo/AsistenciaEntrenamiento.js';
import Jugador from '../../models/Jugador/Jugador.js';
import JugadorPartido from '../../models/Jugador/JugadorPartido.js';
import EstadisticasJugadorPartido from '../../models/Jugador/EstadisticasJugadorPartido.js';
import Notificacion from '../../models/Notificacion.js';
import { plantelVigenteEn } from '../../services/plantelService.js';
import { resumenRival } from '../../services/resumenRivalService.js';
import { hasMatchPermission } from '../../services/matchPermissionService.js';
import { avisarSinBloquear, crear as crearAviso, usuariosDeJugadores, adminsDelEquipo } from '../../services/notificacionService.js';
import {
  admiteRespuestas, lugarDe, modificarConvocatoria, partidoParaConvocar, sincronizarConPartido,
} from '../../services/convocatoriaService.js';
import {
  textoConvocado, textoDesconvocado, textoRecordatorioConvocatoria, textoRespuestaConvocatoria,
} from '../../utils/avisosPuros.js';

const router = express.Router();
const HORA = 3600 * 1000;
const RESPUESTAS = ['sin_respuesta', 'voy', 'no_voy'];

const nombreDe = (j) => j?.alias || [j?.nombre, j?.apellido].filter(Boolean).join(' ').trim() || 'Jugador';
const texto = (v, largo) => (typeof v === 'string' ? v.trim().slice(0, largo) : '');
const convocados = (c) => c.jugadores.filter((j) => j.lugar === 'convocado');
const falla = (status, error) => Object.assign(new Error(error), { status });

/** Los errores con `status` son para mostrar; el resto se loguea. */
const ruta = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error('Error en convocatorias:', error);
    return res.status(500).json({ error: 'No se pudo completar la acción' });
  }
  return undefined;
};

const permiso = (permission) => [
  verificarToken,
  cargarRolDesdeBD,
  requireTeamPermission({
    permission,
    resolveEquipoId: (req) => req.query?.equipo ?? req.body?.equipo,
    missingMessage: 'Se requiere el parámetro equipo',
  }),
];

/** El partido pedido, siempre que lo juegue el equipo sobre el que se validó el permiso. */
const partidoDelEquipo = async (req) => {
  const id = String(req.query?.partido ?? req.body?.partido ?? '');
  const partido = mongoose.Types.ObjectId.isValid(id) ? await partidoParaConvocar(id) : null;
  if (!partido) throw falla(404, 'Partido no encontrado');
  const juega = [partido.equipoLocal, partido.equipoVisitante].some((e) => e && String(e._id) === String(req.equipoIdPermisos));
  if (!juega) throw falla(403, 'El equipo no juega este partido');
  return partido;
};

const convocatoriaAlDia = async (req, partido) => {
  const conv = await Convocatoria.findOne({ equipo: req.equipoIdPermisos, partido: partido._id });
  return conv ? sincronizarConPartido(conv, partido) : null;
};

const exigirPendiente = (partido) => {
  if (partido.estado !== 'programado' || new Date(partido.fecha) <= new Date()) {
    throw falla(409, 'El partido ya se jugó o no está programado');
  }
};

const avisarJugadores = (ids, tipo, contenido, conv, excluir) => {
  if (!ids.length) return;
  avisarSinBloquear(async () => crearAviso(await usuariosDeJugadores(ids), {
    tipo, ...contenido, link: '/partidos', app: 'manager', entidad: 'convocatoria', entidadId: conv._id, excluir: [excluir],
  }));
};

/** Lo que ayuda a elegir: asistencia de los últimos 60 días, semáforo y etiquetas. */
const plantelConDatos = async (equipo, fecha) => {
  const ids = await plantelVigenteEn(equipo, fecha);
  const filtro = { equipo, jugador: { $in: ids } };
  const [fichas, estados, etiquetas, sesiones] = await Promise.all([
    Jugador.find({ _id: { $in: ids } }).select('nombre apellido alias userId').lean(),
    EstadoFisico.find(filtro).sort({ fecha: 1 }).lean(),
    EtiquetasJugador.find(filtro).lean(),
    Entrenamiento.find({ equipo, estado: 'realizado', fecha: { $gte: new Date(Date.now() - 60 * 24 * HORA) } }).select('_id').lean(),
  ]);
  const asistencias = await AsistenciaEntrenamiento.find({ entrenamiento: { $in: sesiones.map((s) => s._id) }, jugador: { $in: ids } })
    .select('jugador estado').lean();

  const estadoDe = new Map(estados.map((e) => [String(e.jugador), { nivel: e.nivel, nota: e.nota }]));
  const etiquetasDe = new Map(etiquetas.map((e) => [String(e.jugador), e.etiquetas]));
  const cuenta = new Map();
  for (const a of asistencias) {
    const c = cuenta.get(String(a.jugador)) ?? { fue: 0, total: 0 };
    const fue = a.estado === 'presente' || a.estado === 'tarde';
    if (fue) c.fue += 1;
    if (fue || a.estado === 'ausente') c.total += 1;
    cuenta.set(String(a.jugador), c);
  }
  return fichas
    .map((j) => {
      const id = String(j._id);
      const c = cuenta.get(id);
      return {
        jugadorId: id,
        jugador: nombreDe(j),
        tieneCuenta: Boolean(j.userId),
        estadoFisico: estadoDe.get(id) ?? null,
        etiquetas: etiquetasDe.get(id) ?? [],
        asistencia: c?.total ? c.fue / c.total : null,
      };
    })
    .sort((a, b) => a.jugador.localeCompare(b.jugador, 'es'));
};

const paraStaff = (c) => c && {
  _id: String(c._id),
  estado: c.estado,
  indicaciones: c.indicaciones,
  compartirRival: c.compartirRival,
  enviadaEn: c.enviadaEn,
  jugadores: c.jugadores.map((j) => ({
    jugadorId: String(j.jugador),
    lugar: j.lugar,
    respuesta: j.respuesta,
    motivo: j.motivo,
    porStaff: j.porStaff,
    respuestaPrevia: j.respuestaPrevia,
  })),
};

/**
 * @swagger
 * /api/convocatorias:
 *   get:
 *     summary: Convocatoria de un equipo para un partido, con plantel y resumen del rival (sólo staff)
 *     tags: [Convocatorias]
 *     security: [{ bearerAuth: [] }]
 */
router.get('/', permiso('players.view_private'), ruta(async (req, res) => {
  const equipo = req.equipoIdPermisos;
  const partido = await partidoDelEquipo(req);
  const [conv, plantel, rival] = await Promise.all([
    convocatoriaAlDia(req, partido),
    plantelConDatos(equipo, partido.fecha),
    resumenRival(equipo, partido),
  ]);
  const notas = rival && await NotasRival.findOne({ equipo, rival: rival.rivalId }).lean();
  const esLocal = String(partido.equipoLocal?._id) === String(equipo);
  res.json({
    partido: {
      _id: String(partido._id),
      fecha: partido.fecha,
      fechaConfirmada: partido.fechaConfirmada !== false,
      estado: partido.estado,
      lugar: lugarDe(partido),
      esCompetencia: Boolean(partido.competencia),
      rival: (esLocal ? partido.equipoVisitante : partido.equipoLocal)?.nombre ?? null,
    },
    convocatoria: paraStaff(conv),
    plantel,
    rival: rival && {
      ...rival,
      notas: {
        jugadorPeligroso: notas?.jugadorPeligroso ?? '',
        openingRush: notas?.openingRush ?? '',
        estilo: notas?.estilo ?? null,
        notas: notas?.notas ?? '',
      },
    },
  });
}));

/**
 * @swagger
 * /api/convocatorias:
 *   put:
 *     summary: Guarda la lista. Si ya se envió, avisa a quienes entran y a quienes salen
 *     tags: [Convocatorias]
 *     security: [{ bearerAuth: [] }]
 */
router.put('/', permiso('lineup.manage'), ruta(async (req, res) => {
  const partido = await partidoDelEquipo(req);
  exigirPendiente(partido);
  const lista = (v) => [...new Set((Array.isArray(v) ? v : []).map(String))];
  const citados = lista(req.body.convocados);
  const espera = lista(req.body.espera).filter((id) => !citados.includes(id));
  const plantel = new Set(await plantelVigenteEn(req.equipoIdPermisos, partido.fecha));
  if ([...citados, ...espera].some((id) => !plantel.has(id))) throw falla(400, 'Hay jugadores que no están en el plantel para esa fecha');

  const clave = { equipo: req.equipoIdPermisos, partido: partido._id };
  await Convocatoria.updateOne(clave, { $setOnInsert: { creadoPor: req.user.uid, __v: 0 } }, { upsert: true });
  const { _id } = await convocatoriaAlDia(req, partido);

  let entran = [];
  let salen = [];
  const conv = await modificarConvocatoria(_id, (c) => {
    if (c.estado === 'enviada' && citados.length === 0) throw falla(400, 'Tiene que quedar al menos un convocado');
    const previos = new Map(c.jugadores.map((j) => [String(j.jugador), j.toObject()]));
    const antes = convocados(c).map((j) => String(j.jugador));
    entran = c.estado === 'enviada' ? citados.filter((id) => !antes.includes(id)) : [];
    salen = c.estado === 'enviada' ? antes.filter((id) => !citados.includes(id)) : [];
    const armar = (lugar) => (id) => {
      const previo = previos.get(id);
      return previo?.lugar === lugar ? previo : { jugador: id, lugar };
    };
    c.set({
      jugadores: [...citados.map(armar('convocado')), ...espera.map(armar('espera'))],
      indicaciones: texto(req.body.indicaciones, 1000),
      compartirRival: req.body.compartirRival === true,
    });
    return true;
  });
  avisarJugadores(entran, 'convocatoria-convocado', textoConvocado(partido.fecha), conv, req.user.uid);
  avisarJugadores(salen, 'convocatoria-cambiada', textoDesconvocado(partido.fecha), conv, req.user.uid);
  res.json(paraStaff(conv));
}));

/**
 * @swagger
 * /api/convocatorias/enviar:
 *   post:
 *     summary: Envía la convocatoria a los convocados
 *     tags: [Convocatorias]
 *     security: [{ bearerAuth: [] }]
 */
router.post('/enviar', permiso('lineup.manage'), ruta(async (req, res) => {
  const partido = await partidoDelEquipo(req);
  exigirPendiente(partido);
  if (partido.fechaConfirmada === false) throw falla(409, 'El partido todavía no tiene fecha confirmada: la convocatoria queda en borrador');
  const previa = await Convocatoria.findOne({ equipo: req.equipoIdPermisos, partido: partido._id }).select('_id').lean();
  if (!previa) throw falla(404, 'Primero guardá la lista de convocados');

  let nueva = false;
  const conv = await modificarConvocatoria(previa._id, (c) => {
    nueva = c.estado === 'borrador';
    if (!nueva) return false;
    if (convocados(c).length === 0) throw falla(400, 'Elegí al menos un convocado');
    c.set({ estado: 'enviada', enviadaEn: new Date(), fechaPartido: partido.fecha, lugarPartido: lugarDe(partido) });
    return true;
  });
  if (nueva) avisarJugadores(convocados(conv).map((j) => j.jugador), 'convocatoria-convocado', textoConvocado(partido.fecha), conv, req.user.uid);
  res.json(paraStaff(conv));
}));

/**
 * @swagger
 * /api/convocatorias/recordatorio:
 *   post:
 *     summary: Recuerda a quienes no respondieron (uno cada 4 horas)
 *     tags: [Convocatorias]
 *     security: [{ bearerAuth: [] }]
 */
router.post('/recordatorio', permiso('lineup.manage'), ruta(async (req, res) => {
  const partido = await partidoDelEquipo(req);
  const conv = await convocatoriaAlDia(req, partido);
  if (!conv || !admiteRespuestas(conv, partido)) throw falla(409, 'Esta convocatoria no admite respuestas');
  const reciente = await Notificacion.exists({
    tipo: 'convocatoria-recordatorio', entidadId: String(conv._id), createdAt: { $gte: new Date(Date.now() - 4 * HORA) },
  });
  if (reciente) throw falla(429, 'Ya se envió un recordatorio hace poco');
  const faltan = convocados(conv).filter((j) => j.respuesta === 'sin_respuesta').map((j) => j.jugador);
  const enviados = await crearAviso(await usuariosDeJugadores(faltan), {
    tipo: 'convocatoria-recordatorio', ...textoRecordatorioConvocatoria(partido.fecha),
    link: '/partidos', app: 'manager', entidad: 'convocatoria', entidadId: conv._id,
  });
  res.json({ ok: true, enviados: enviados.length });
}));

/**
 * @swagger
 * /api/convocatorias/respuesta-staff:
 *   put:
 *     summary: El staff carga la respuesta de un convocado
 *     tags: [Convocatorias]
 *     security: [{ bearerAuth: [] }]
 */
router.put('/respuesta-staff', permiso('lineup.manage'), ruta(async (req, res) => {
  const { respuesta, motivo, jugador } = req.body;
  if (!RESPUESTAS.includes(respuesta)) throw falla(400, 'Respuesta inválida');
  const partido = await partidoDelEquipo(req);
  const actual = await convocatoriaAlDia(req, partido);
  if (!actual || !admiteRespuestas(actual, partido)) throw falla(409, 'Esta convocatoria no admite respuestas');
  const conv = await modificarConvocatoria(actual._id, (c) => {
    const fila = convocados(c).find((j) => String(j.jugador) === String(jugador));
    if (!fila) throw falla(404, 'Ese jugador no está convocado');
    const respondio = respuesta !== 'sin_respuesta';
    fila.set({
      respuesta, motivo: respuesta === 'no_voy' ? texto(motivo, 200) : '', respondidoEn: respondio ? new Date() : null, porStaff: respondio,
    });
    return true;
  });
  res.json(paraStaff(conv));
}));

/**
 * @swagger
 * /api/convocatorias/alineacion:
 *   post:
 *     summary: Pasa a la alineación los que van y los que el DT confirme, sin tocar lo ya cargado
 *     tags: [Convocatorias]
 *     security: [{ bearerAuth: [] }]
 */
router.post('/alineacion', permiso('lineup.manage'), ruta(async (req, res) => {
  const partido = await partidoDelEquipo(req);
  // En una competencia la carga la organización, que recibe la lista como sugerencia.
  if (partido.competencia) throw falla(403, 'En una competencia la alineación la carga la organización');
  const conv = await convocatoriaAlDia(req, partido);
  if (!conv || conv.estado !== 'enviada') throw falla(409, 'La convocatoria no está enviada');
  const confirmados = new Set((Array.isArray(req.body.confirmados) ? req.body.confirmados : []).map(String));
  const van = convocados(conv).filter((j) => j.respuesta === 'voy' || confirmados.has(String(j.jugador))).map((j) => String(j.jugador));
  const yaEstan = new Set((await JugadorPartido.find({ partido: partido._id, jugador: { $in: van } }).select('jugador').lean()).map((j) => String(j.jugador)));

  let agregados = 0;
  for (const jugador of van.filter((id) => !yaEstan.has(id))) {
    try {
      const jp = await JugadorPartido.create({ partido: partido._id, jugador, equipo: req.equipoIdPermisos, creadoPor: req.user.uid });
      await EstadisticasJugadorPartido.create({ jugadorPartido: jp._id, throws: 0, hits: 0, outs: 0, catches: 0, creadoPor: req.user.uid });
      agregados += 1;
    } catch (error) {
      if (error.code !== 11000) throw error; // lo cargó otra persona recién
    }
  }
  res.json({ ok: true, agregados, yaEstaban: yaEstan.size });
}));

/**
 * @swagger
 * /api/convocatorias/sugerencia:
 *   get:
 *     summary: Quiénes confirmaron, para quien carga la alineación del partido
 *     description: Sólo desde 12 horas antes del partido. No incluye motivos, suplentes ni quién falta responder.
 *     tags: [Convocatorias]
 *     security: [{ bearerAuth: [] }]
 */
router.get('/sugerencia', verificarToken, cargarRolDesdeBD, ruta(async (req, res) => {
  const partidoId = String(req.query.partido ?? '');
  const puede = await hasMatchPermission({ partidoId, usuarioId: req.user.uid, rolGlobal: req.user.rol, permission: 'match.lineup' });
  if (!puede) throw falla(403, 'No tenés permisos sobre este partido');
  const partido = await partidoParaConvocar(partidoId);
  if (!partido || new Date(partido.fecha) - Date.now() > 12 * HORA) return res.json({ equipos: [] });

  const convs = await Convocatoria.find({ partido: partidoId, estado: 'enviada' }).populate('jugadores.jugador', 'nombre apellido alias').lean();
  return res.json({
    equipos: convs.map((c) => ({
      equipo: String(c.equipo),
      jugadores: convocados(c).filter((j) => j.respuesta === 'voy' && j.jugador)
        .map((j) => ({ jugadorId: String(j.jugador._id), jugador: nombreDe(j.jugador) })),
    })).filter((e) => e.jugadores.length > 0),
  });
}));

// ------------------------------------------------------------------------------ lado del jugador

const misFichas = (uid) => Jugador.find({ userId: uid }).select('nombre apellido alias').lean();

/**
 * @swagger
 * /api/convocatorias/mias:
 *   get:
 *     summary: Convocatorias de las fichas del usuario, desde ayer en adelante
 *     tags: [Convocatorias]
 *     security: [{ bearerAuth: [] }]
 */
router.get('/mias', verificarToken, ruta(async (req, res) => {
  const fichas = await misFichas(req.user.uid);
  const convs = await Convocatoria.find({
    estado: { $ne: 'borrador' },
    jugadores: { $elemMatch: { jugador: { $in: fichas.map((f) => f._id) }, lugar: 'convocado' } },
    fechaPartido: { $gte: new Date(Date.now() - 24 * HORA) },
  }).populate('equipo', 'nombre escudo');

  const salida = [];
  for (const previa of convs) {
    const partido = await partidoParaConvocar(previa.partido);
    if (!partido || !previa.equipo) continue;
    const { equipo } = previa;
    const conv = await sincronizarConPartido(previa, partido);
    await conv.populate('jugadores.jugador', 'nombre apellido alias');
    const citados = convocados(conv).filter((j) => j.jugador);
    const esLocal = String(partido.equipoLocal?._id) === String(equipo._id);
    for (const ficha of fichas) {
      const mia = citados.find((j) => String(j.jugador._id) === String(ficha._id));
      if (!mia) continue;
      salida.push({
        _id: String(conv._id),
        partidoId: String(partido._id),
        jugadorId: String(ficha._id),
        jugador: nombreDe(ficha),
        fecha: partido.fecha,
        lugar: lugarDe(partido),
        estadoPartido: partido.estado,
        equipo: { _id: String(equipo._id), nombre: equipo.nombre, escudo: equipo.escudo },
        rival: (esLocal ? partido.equipoVisitante : partido.equipoLocal)?.nombre ?? null,
        indicaciones: conv.indicaciones,
        compartirRival: conv.compartirRival,
        abierta: admiteRespuestas(conv, partido),
        respuesta: mia.respuesta,
        motivo: mia.motivo,
        porStaff: mia.porStaff,
        respuestaPrevia: mia.respuestaPrevia,
        convocados: citados.map((j) => ({ jugadorId: String(j.jugador._id), jugador: nombreDe(j.jugador), respuesta: j.respuesta })),
      });
    }
  }
  res.json({ convocatorias: salida.sort((a, b) => new Date(a.fecha) - new Date(b.fecha)) });
}));

/** La convocatoria y mi ficha en ella; sólo si estoy convocado (en espera no cuenta). */
const miConvocatoria = async (req) => {
  const fichas = new Set((await misFichas(req.user.uid)).map((f) => String(f._id)));
  const pedida = req.body?.jugador ? String(req.body.jugador) : null;
  const conv = await Convocatoria.findById(req.params.id);
  const fila = conv && conv.estado !== 'borrador' && convocados(conv).find((j) => {
    const id = String(j.jugador);
    return fichas.has(id) && (!pedida || pedida === id);
  });
  if (!fila) throw falla(404, 'No estás en esta convocatoria');
  return { conv, jugadorId: String(fila.jugador) };
};

/**
 * @swagger
 * /api/convocatorias/{id}/rival:
 *   get:
 *     summary: Resumen del rival, si el DT lo compartió con los convocados
 *     tags: [Convocatorias]
 *     security: [{ bearerAuth: [] }]
 */
router.get('/:id/rival', validarObjectId, verificarToken, ruta(async (req, res) => {
  const { conv } = await miConvocatoria(req);
  if (!conv.compartirRival) throw falla(403, 'El DT no compartió el resumen del rival');
  res.json({ rival: await resumenRival(String(conv.equipo), await partidoParaConvocar(conv.partido)) });
}));

/**
 * @swagger
 * /api/convocatorias/{id}/respuesta:
 *   put:
 *     summary: El jugador responde si va o no al partido
 *     tags: [Convocatorias]
 *     security: [{ bearerAuth: [] }]
 */
router.put('/:id/respuesta', validarObjectId, verificarToken, ruta(async (req, res) => {
  const { respuesta } = req.body ?? {};
  if (!RESPUESTAS.includes(respuesta)) throw falla(400, 'Respuesta inválida');
  const { conv: previa, jugadorId } = await miConvocatoria(req);
  const partido = await partidoParaConvocar(previa.partido);
  const actual = partido && await sincronizarConPartido(previa, partido);
  if (!actual || !admiteRespuestas(actual, partido)) throw falla(409, 'Esta convocatoria ya no admite respuestas');

  let cambio = false;
  let corrigeAlStaff = false;
  const conv = await modificarConvocatoria(actual._id, (c) => {
    const fila = convocados(c).find((j) => String(j.jugador) === jugadorId);
    if (!fila) throw falla(409, 'Ya no estás en esta convocatoria');
    cambio = fila.respuesta !== respuesta;
    corrigeAlStaff = cambio && fila.porStaff;
    fila.set({
      respuesta,
      motivo: respuesta === 'no_voy' ? texto(req.body.motivo, 200) : '',
      respondidoEn: respuesta === 'sin_respuesta' ? null : new Date(),
      porStaff: false,
    });
    return true;
  });

  if (cambio && respuesta !== 'sin_respuesta') {
    avisarSinBloquear(async () => {
      const siguiente = conv.jugadores.find((j) => j.lugar === 'espera')?.jugador;
      const fichas = await Jugador.find({ _id: { $in: [jugadorId, siguiente].filter(Boolean) } }).select('nombre apellido alias').lean();
      const nombre = (id) => nombreDe(fichas.find((f) => String(f._id) === String(id)));
      await crearAviso(await adminsDelEquipo(conv.equipo, 'lineup.manage'), {
        tipo: 'convocatoria-respuesta',
        ...textoRespuestaConvocatoria({
          jugador: nombre(jugadorId),
          respuesta,
          fecha: partido.fecha,
          motivo: texto(req.body.motivo, 200),
          urgente: respuesta === 'no_voy' && new Date(partido.fecha) - Date.now() < 24 * HORA,
          siguiente: respuesta === 'no_voy' && siguiente ? nombre(siguiente) : null,
          corrigeAlStaff,
        }),
        link: `/partidos?convocatoria=${partido._id}`,
        app: 'dt',
        entidad: 'convocatoria',
        entidadId: conv._id,
        excluir: [req.user.uid],
      });
    });
  }
  res.json({ ok: true, respuesta });
}));

export default router;
