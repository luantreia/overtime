// services/etapasStaffService.js
//
// La historia del cuerpo técnico: quién fue DT, videoanalista o preparador físico de cada equipo y
// en qué período. Se escribe sola cuando cambian los roles de un miembro.
import EtapaStaff from '../models/Equipo/EtapaStaff.js';
import { TEAM_STAFF_ROLES } from '../constants/teamPermissions.js';
import { rolesDe } from '../utils/rolesDeMiembro.js';

const DIA = 86400000;

export const cargosDe = (miembro) => (miembro?.estado === 'activo' ? rolesDe(miembro).filter((r) => TEAM_STAFF_ROLES.includes(r)) : []);

/**
 * Deja las etapas abiertas iguales a los cargos de `ahora` (null si se borró el miembro).
 * `antes` es cómo estaba guardado: quien ya estaba cuando no se llevaba la historia no tiene
 * etapas, y cuenta desde que se lo sumó.
 */
export async function sincronizarEtapas({ antes, ahora, session = null }) {
  const { equipo, usuarioId } = ahora ?? antes;
  const quien = { equipo, usuarioId: String(usuarioId) };
  const opciones = { session };
  if (antes && cargosDe(antes).length && !(await EtapaStaff.exists(quien).session(session))) {
    await EtapaStaff.create(cargosDe(antes).map((rol) => ({ ...quien, rol, desde: antes.createdAt ?? new Date() })), { ...opciones, ordered: true });
  }

  const cargos = cargosDe(ahora);
  const abiertas = await EtapaStaff.find({ ...quien, hasta: null }).session(session);
  const hoy = new Date();
  for (const etapa of abiertas.filter((e) => !cargos.includes(e.rol))) {
    // Menos de un día en el cargo es un error de carga, no una etapa.
    if (hoy - etapa.desde < DIA) await etapa.deleteOne(opciones);
    else await etapa.set({ hasta: hoy }).save(opciones);
  }
  const nuevos = cargos.filter((rol) => !abiertas.some((e) => e.rol === rol));
  if (nuevos.length) await EtapaStaff.create(nuevos.map((rol) => ({ ...quien, rol, desde: hoy })), { ...opciones, ordered: true });
}

/** Error legible de `{ rol: fecha }`, o null. */
export function errorDeInicios(inicios) {
  if (inicios === undefined) return null;
  if (!inicios || typeof inicios !== 'object' || Array.isArray(inicios)) return 'Las fechas de inicio no son válidas';
  for (const [rol, fecha] of Object.entries(inicios)) {
    const f = typeof fecha === 'string' ? new Date(fecha) : null;
    if (!TEAM_STAFF_ROLES.includes(rol) || !f || Number.isNaN(f.getTime()) || f.getUTCFullYear() < 1990) return 'La fecha de inicio no es válida';
    if (f > new Date()) return 'La fecha de inicio no puede ser futura';
  }
  return null;
}

/** Corrige desde cuándo está en cada cargo que tiene hoy. */
export async function fijarInicios(miembro, inicios) {
  if (!inicios) return;
  // Si es de antes de llevar la historia, primero se le escriben las etapas.
  await sincronizarEtapas({ antes: miembro, ahora: miembro });
  const { equipo, usuarioId } = miembro;
  for (const [rol, fecha] of Object.entries(inicios)) {
    await EtapaStaff.updateOne({ equipo, usuarioId: String(usuarioId), rol, hasta: null }, { $set: { desde: new Date(fecha) } });
  }
}

/** Desde cuándo está cada miembro en sus cargos: `[{ rol: fecha }]`, en el mismo orden. */
export async function iniciosDe(miembros) {
  const etapas = await EtapaStaff.find({ equipo: { $in: miembros.map((m) => m.equipo) }, hasta: null }).lean();
  const clave = (e, rol) => `${e.equipo}:${e.usuarioId}:${rol}`;
  const desde = new Map(etapas.map((e) => [clave(e, e.rol), e.desde]));
  return miembros.map((m) => Object.fromEntries(cargosDe(m).map((rol) => [rol, desde.get(clave(m, rol)) ?? m.createdAt])));
}
