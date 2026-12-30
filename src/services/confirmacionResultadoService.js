// services/confirmacionResultadoService.js
//
// Al terminar un partido de competencia, un responsable de cada equipo confirma el resultado o lo
// reclama. El resultado vale desde que se carga (la tabla y la llave no esperan a nadie); si nadie
// reclama en HORAS_PARA_RESPONDER, queda firme. Un reclamo lo resuelve quien organiza.
import mongoose from 'mongoose';
import ConfirmacionResultado from '../models/Partido/ConfirmacionResultado.js';
import Partido from '../models/Partido/Partido.js';
import { hasTeamPermission } from './teamPermissionService.js';
import { hasCompetenciaPermission } from './competenciaPermissionService.js';
import { operaTemporada, temporadaDePartido } from './anfitrionaService.js';
import { adminsDelEquipo, avisarSinBloquear, crear } from './notificacionService.js';

export const HORAS_PARA_RESPONDER = 48;
// Los partidos viejos que se cargan ahora (historial, importaciones) no le preguntan nada a nadie.
const DIAS_RECIENTE = 7;
const LADOS = ['local', 'visitante'];
const PERMISO_EQUIPO = 'lineup.manage';

export class ConfirmacionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** 'pendiente' | 'confirmado' | 'reclamado'. El vencimiento se calcula al leer: no hay tarea programada. */
export function estadoDeConfirmacion(c, ahora = new Date()) {
  if (c.resolucion) return 'confirmado';
  if (LADOS.some((l) => c[l].estado === 'reclamado')) return 'reclamado';
  if (LADOS.every((l) => c[l].estado === 'confirmado')) return 'confirmado';
  return new Date(c.vence) <= ahora ? 'confirmado' : 'pendiente';
}

const nuevoVencimiento = () => new Date(Date.now() + HORAS_PARA_RESPONDER * 3600000);
const nombresDe = async (partidoId) => {
  const p = await Partido.findById(partidoId).select('equipoLocal equipoVisitante').populate('equipoLocal equipoVisitante', 'nombre').lean();
  return { local: p?.equipoLocal?.nombre ?? 'Local', visitante: p?.equipoVisitante?.nombre ?? 'Visitante' };
};

/** Avisa a los responsables de los dos equipos. */
function avisarEquipos(c, tipo, titulo, cola = '') {
  avisarSinBloquear(async () => {
    const n = await nombresDe(c.partido);
    for (const lado of LADOS) {
      await crear(await adminsDelEquipo(c[lado].equipo, PERMISO_EQUIPO), {
        tipo,
        titulo,
        mensaje: `${n.local} ${c.marcadorLocal} - ${c.marcadorVisitante} ${n.visitante}. ${cola}`.trim().slice(0, 500),
        link: '/dashboard',
        app: 'dt',
        entidad: 'partido',
        entidadId: c.partido,
      });
    }
  });
}
const pedirRespuesta = (c) => avisarEquipos(c, 'resultado-confirmar', 'Confirmá el resultado',
  `Si está mal, reclamalo antes de ${HORAS_PARA_RESPONDER} horas.`);

/**
 * Pone la confirmación al día con el resultado del partido. Se llama cada vez que se guarda un
 * partido finalizado, así que compara contra lo que ya había en vez de confiar en quién la llamó.
 */
export async function abrirConfirmacion(partidoId) {
  const p = await Partido.findById(partidoId)
    .select('estado competencia isRanked equipoLocal equipoVisitante marcadorLocal marcadorVisitante fecha').lean();
  if (!p || p.estado !== 'finalizado' || !p.competencia || p.isRanked || !p.equipoLocal || !p.equipoVisitante) return null;

  const marcador = { marcadorLocal: p.marcadorLocal ?? 0, marcadorVisitante: p.marcadorVisitante ?? 0 };
  const deCero = {
    ...marcador, competencia: p.competencia, vence: nuevoVencimiento(), resolucion: null,
    local: { equipo: p.equipoLocal }, visitante: { equipo: p.equipoVisitante },
  };
  const previa = await ConfirmacionResultado.findOne({ partido: partidoId });
  if (!previa) {
    if (new Date(p.fecha).getTime() < Date.now() - DIAS_RECIENTE * 86400000) return null;
    try {
      const creada = await ConfirmacionResultado.create({ partido: partidoId, ...deCero });
      pedirRespuesta(creada);
      return creada;
    } catch (error) {
      // Otro guardado simultáneo la creó primero, quizás con el marcador anterior: se compara de nuevo.
      if (error.code === 11000) return abrirConfirmacion(partidoId);
      throw error;
    }
  }

  const mismosEquipos = String(previa.local.equipo) === String(p.equipoLocal) && String(previa.visitante.equipo) === String(p.equipoVisitante);
  const mismoMarcador = previa.marcadorLocal === marcador.marcadorLocal && previa.marcadorVisitante === marcador.marcadorVisitante;
  if (mismosEquipos && mismoMarcador) return previa;

  const habiaReclamo = LADOS.some((l) => previa[l].estado === 'reclamado');
  const yaRespondieron = LADOS.some((l) => previa[l].estado !== 'pendiente');
  if (mismosEquipos && (habiaReclamo || previa.resolucion)) {
    // La organización corrigió después de un reclamo: es la decisión final, no abre otra ronda.
    previa.set({ ...marcador, resolucion: { accion: 'corregido', en: new Date() } });
    await previa.save();
    avisarEquipos(previa, 'resultado-resuelto', 'Se corrigió el resultado');
    return previa;
  }
  previa.set(deCero);
  await previa.save();
  // Un arreglo a los pocos minutos, antes de que nadie conteste, no manda un segundo aviso.
  if (yaRespondieron || !mismosEquipos) pedirRespuesta(previa);
  return previa;
}

const buscar = async (partidoId) => {
  const c = mongoose.isValidObjectId(partidoId) ? await ConfirmacionResultado.findOne({ partido: partidoId }) : null;
  const partido = c && await Partido.findById(partidoId);
  if (!c || partido?.estado !== 'finalizado') throw new ConfirmacionError(404, 'Este partido no tiene un resultado para confirmar');
  return { c, partido };
};

/** Un responsable confirma o reclama por su equipo. `marcador*` es el que tenía a la vista. */
export async function responder({ partidoId, equipoId, respuesta, motivo, marcadorLocal, marcadorVisitante, uid, rol }) {
  if (!['confirmado', 'reclamado'].includes(respuesta)) throw new ConfirmacionError(400, 'Indicá si confirmás o reclamás el resultado');
  const texto = String(motivo ?? '').trim();
  if (respuesta === 'reclamado' && !texto) throw new ConfirmacionError(400, 'Contá qué está mal para que la organización pueda revisarlo');
  if (texto.length > 500) throw new ConfirmacionError(400, 'El motivo puede tener hasta 500 caracteres');

  if (![marcadorLocal, marcadorVisitante].every(Number.isInteger)) throw new ConfirmacionError(400, 'Falta el resultado que estás respondiendo');

  const { c } = await buscar(partidoId);
  const lado = LADOS.find((l) => String(c[l].equipo) === String(equipoId));
  if (!lado) throw new ConfirmacionError(400, 'Ese equipo no jugó este partido');
  if (!(await hasTeamPermission({ equipoId, usuarioId: uid, rolGlobal: rol, permission: PERMISO_EQUIPO }))) {
    throw new ConfirmacionError(403, 'Sólo puede responder un responsable del equipo');
  }
  if (c.resolucion) throw new ConfirmacionError(409, 'La organización ya resolvió este resultado');
  const vencio = new Date(c.vence) <= new Date();
  if (vencio && c[lado].estado !== 'reclamado') {
    throw new ConfirmacionError(409, 'Se vencio el plazo y el resultado quedó firme. Si hay un error, hablá con la organización.');
  }

  // El marcador va en el filtro: si lo corrigieron mientras tanto, nadie confirma lo que no vio.
  const actualizada = await ConfirmacionResultado.findOneAndUpdate(
    { _id: c._id, resolucion: null, marcadorLocal, marcadorVisitante },
    { $set: { [`${lado}.estado`]: respuesta, [`${lado}.motivo`]: respuesta === 'reclamado' ? texto : '', [`${lado}.por`]: uid, [`${lado}.en`]: new Date() } },
    { new: true },
  );
  if (!actualizada) throw new ConfirmacionError(409, 'El resultado cambió mientras lo mirabas. Volvé a revisarlo.');
  return actualizada;
}

const puedeResolver = async (partido, uid, rol) => (await hasCompetenciaPermission({
  competenciaId: String(partido.competencia), usuarioId: uid, rolGlobal: rol, permission: 'matches.approve',
})) || operaTemporada({ temporadaId: await temporadaDePartido(partido), usuarioId: uid });

/** Quien organiza mantiene el resultado o lo corrige. Cierra el reclamo. */
export async function resolver({ partidoId, accion, marcadorLocal, marcadorVisitante, nota, uid, rol }) {
  if (!['mantenido', 'corregido'].includes(accion)) throw new ConfirmacionError(400, 'Indicá si mantenés o corregís el resultado');
  const { c, partido } = await buscar(partidoId);
  if (!(await puedeResolver(partido, uid, rol))) throw new ConfirmacionError(403, 'Lo resuelve quien organiza la competencia');
  if (estadoDeConfirmacion(c) !== 'reclamado') throw new ConfirmacionError(409, 'Este resultado no tiene un reclamo abierto');

  const corrige = accion === 'corregido';
  const nuevo = corrige ? [marcadorLocal, marcadorVisitante] : [c.marcadorLocal, c.marcadorVisitante];
  if (!nuevo.every((n) => Number.isInteger(n) && n >= 0 && n <= 999)) throw new ConfirmacionError(400, 'El marcador tiene que ser un número entero');
  if (corrige && nuevo[0] === c.marcadorLocal && nuevo[1] === c.marcadorVisitante) {
    throw new ConfirmacionError(400, 'Ese es el resultado que ya está cargado');
  }

  // Primero se cierra (el filtro evita que dos personas lo resuelvan a la vez) y después se corrige el
  // partido: al guardarlo, abrirConfirmacion ya encuentra el marcador nuevo y no hace nada.
  const cerrada = await ConfirmacionResultado.findOneAndUpdate(
    { _id: c._id, resolucion: null, marcadorLocal: c.marcadorLocal, marcadorVisitante: c.marcadorVisitante },
    { $set: { marcadorLocal: nuevo[0], marcadorVisitante: nuevo[1], resolucion: { accion, nota: String(nota ?? '').trim().slice(0, 500), por: uid, en: new Date() } } },
    { new: true },
  );
  if (!cerrada) throw new ConfirmacionError(409, 'Alguien más lo resolvió recién. Actualizá la página.');

  if (corrige) {
    try {
      partido.set({ marcadorLocal: nuevo[0], marcadorVisitante: nuevo[1], marcadorModificadoManualmente: true });
      await partido.save();
    } catch (error) {
      await ConfirmacionResultado.updateOne({ _id: c._id }, { $set: { marcadorLocal: c.marcadorLocal, marcadorVisitante: c.marcadorVisitante, resolucion: null } });
      throw error;
    }
  }
  avisarEquipos(cerrada, 'resultado-resuelto', corrige ? 'Se corrigió el resultado' : 'La organización mantuvo el resultado', cerrada.resolucion.nota);
  return { confirmacion: cerrada, avisoLlave: partido.$locals.avisoLlave };
}

const listar = async (filtro) => {
  const docs = await ConfirmacionResultado.find({ resolucion: null, ...filtro })
    .populate({
      path: 'partido',
      select: 'fecha estado equipoLocal equipoVisitante temporada fase',
      populate: { path: 'equipoLocal equipoVisitante', select: 'nombre escudo' },
    })
    .populate('competencia', 'nombre')
    .sort({ vence: 1 })
    .lean();
  // Un partido reabierto o borrado no tiene nada para confirmar.
  return docs.filter((d) => d.partido?.estado === 'finalizado');
};
const ficha = (d) => ({
  partido: String(d.partido._id),
  fecha: d.partido.fecha,
  competencia: d.competencia,
  local: { ...d.partido.equipoLocal, marcador: d.marcadorLocal },
  visitante: { ...d.partido.equipoVisitante, marcador: d.marcadorVisitante },
  vence: d.vence,
});

/** Lo que le falta responder a un equipo, y sus reclamos abiertos. */
export async function pendientesDeEquipo({ equipoId, uid, rol }) {
  if (!(await hasTeamPermission({ equipoId, usuarioId: uid, rolGlobal: rol, permission: PERMISO_EQUIPO }))) {
    throw new ConfirmacionError(403, 'No tenés permisos sobre este equipo');
  }
  const docs = await listar({
    $or: LADOS.flatMap((l) => [
      { [`${l}.equipo`]: equipoId, [`${l}.estado`]: 'pendiente', vence: { $gt: new Date() } },
      { [`${l}.equipo`]: equipoId, [`${l}.estado`]: 'reclamado' },
    ]),
  });
  return docs.map((d) => {
    const mia = LADOS.map((l) => d[l]).find((r) => String(r.equipo) === String(equipoId));
    return { ...ficha(d), respuesta: mia.estado, motivo: mia.motivo };
  });
}

/**
 * Reclamos abiertos de estas competencias, con lo que dijo cada equipo. `recibidas` son temporadas
 * de otra organización que ésta recibe: de esas competencias, sólo los de esa temporada.
 */
export async function reclamosDeCompetencias(competencias, recibidas = []) {
  const docs = await listar({
    competencia: { $in: [...competencias, ...recibidas.map((t) => t.competencia)] },
    $or: LADOS.map((l) => ({ [`${l}.estado`]: 'reclamado' })),
  });
  const propias = new Set(competencias.map(String));
  const abiertas = new Set(recibidas.map((t) => String(t._id)));
  const suyos = [];
  for (const d of docs) {
    if (propias.has(String(d.competencia?._id)) || abiertas.has(String(await temporadaDePartido(d.partido)))) suyos.push(d);
  }
  return suyos.map((d) => ({
    ...ficha(d),
    respuestas: LADOS.map((l) => ({ lado: l, estado: d[l].estado, motivo: d[l].motivo })),
  }));
}
