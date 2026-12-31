// services/bandejaSolicitudes.js
//
// Qué solicitudes le tocan a una persona. Quién aprueba depende del tipo y sale de
// obtenerAdminsParaSolicitud, así que no se puede pedir en la consulta: hay que mirarlas todas y
// recién después paginar. Paginar antes escondía lo propio detrás de lo ajeno.
import SolicitudEdicion from '../models/SolicitudEdicion.js';
import { obtenerAdminsParaSolicitud } from './obtenerAdminsParaSolicitud.js';

/** Del historial se miran las últimas; las pendientes, siempre todas. */
const MAX_HISTORIAL = 1000;
const EN_PARALELO = 10;
const VIGENCIA_MS = { pendiente: 60_000, resuelta: 600_000 };

// Los aprobadores de una solicitud son los mismos la mire quien la mire, y los paneles consultan
// cada 30 segundos: se recuerdan un rato. Sólo decide qué se lista; aprobar verifica de nuevo.
const recordados = new Map();

/** @returns {Promise<{ uids: Set<string>, grupos: Record<string, string[]> }>} */
export function aprobadoresDe(s) {
  const clave = `${s._id}:${new Date(s.updatedAt ?? 0).getTime()}`;
  const ahora = Date.now();
  const guardado = recordados.get(clave);
  if (guardado && guardado.vence > ahora) return guardado.quienes;

  if (recordados.size > 5000) {
    for (const [k, v] of recordados) if (v.vence <= ahora) recordados.delete(k);
    if (recordados.size > 5000) recordados.clear();
  }
  // Se guarda la promesa: dos pedidos a la vez hacen el trabajo una sola vez.
  const quienes = obtenerAdminsParaSolicitud(s.tipo, s.entidad, s.datosPropuestos || {}, s)
    .then(({ all, grupos }) => ({ uids: new Set(all.map(String)), grupos }));
  recordados.set(clave, { quienes, vence: ahora + (s.estado === 'pendiente' ? VIGENCIA_MS.pendiente : VIGENCIA_MS.resuelta) });
  quienes.catch(() => recordados.delete(clave));
  return quienes;
}

/** Para las pruebas. */
export const olvidarAprobadores = () => recordados.clear();

/**
 * Ids de las solicitudes que la persona puede aprobar y, con `propias`, también las que creó.
 * De la más nueva a la más vieja.
 */
export async function idsDeLaBandeja({ filtro, uid, propias = false }) {
  const campos = 'tipo entidad datosPropuestos creadoPor estado escaladaEn createdAt updatedAt';
  const buscar = (extra) => SolicitudEdicion.find({ $and: [filtro, extra] }).sort({ createdAt: -1, _id: -1 }).select(campos);
  const [pendientes, historial] = await Promise.all([
    buscar({ estado: 'pendiente' }).lean(),
    filtro.estado === 'pendiente' ? [] : buscar({ estado: { $ne: 'pendiente' } }).limit(MAX_HISTORIAL).lean(),
  ]);
  const candidatas = [...pendientes, ...historial];

  const toca = new Array(candidatas.length).fill(false);
  let siguiente = 0;
  await Promise.all(Array.from({ length: EN_PARALELO }, async () => {
    while (siguiente < candidatas.length) {
      const i = siguiente;
      siguiente += 1;
      const s = candidatas[i];
      // Una solicitud que apunta a algo borrado no puede dejar sin lista a nadie.
      toca[i] = (propias && String(s.creadoPor) === String(uid))
        || await aprobadoresDe(s).then(({ uids }) => uids.has(String(uid))).catch(() => false);
    }
  }));
  return candidatas
    .filter((_, i) => toca[i])
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt) || (String(b._id) > String(a._id) ? 1 : -1))
    .map((s) => s._id);
}
