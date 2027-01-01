// services/gestionEquiposService.js
//
// La organización que administra un equipo afiliado: datos, plantel y entrenamientos (la lista exacta
// es PERMISOS_GESTION_ORGANIZACION). Lo ejercen sus admins y quienes tienen `teams.manage`.
//
// Hay dos entradas. Si el equipo tiene admin, lo prende y lo apaga él. Si no tiene, lo asigna Overtime,
// y se apaga solo cuando el equipo consigue el suyo.
import Afiliacion from '../models/Organizacion/Afiliacion.js';
import Organizacion from '../models/Organizacion.js';
import MiembroOrganizacion from '../models/Organizacion/MiembroOrganizacion.js';
import Equipo from '../models/Equipo/Equipo.js';
import MiembroEquipo from '../models/Equipo/MiembroEquipo.js';
import JugadorEquipo from '../models/Jugador/JugadorEquipo.js';
import Usuario from '../models/Usuario.js';
import { mergeOrgPermissions, orgPermissionImplies } from '../constants/orgPermissions.js';
import { rolesDe } from '../utils/rolesDeMiembro.js';
import { AfiliacionError } from './afiliacionService.js';
import { esAdminDeOrganizacion, hasOrgPermission } from './orgPermissionService.js';
import { gestionDelEquipo, hasTeamPermission } from './teamPermissionService.js';
import { adminsDeLaOrganizacion, avisarSinBloquear, crear } from './notificacionService.js';
import { SIN_EQUIPOS_DE_COLOR } from '../utils/equiposDeColor.js';

const YA_TIENE = 'Ya lo administra otra organización.';
const prendida = (origen, por) => ({ activa: true, origen, por, desde: new Date(), hasta: null });
const APAGADA = { 'gestion.activa': false };

/** De estos equipos, los que no administra nadie propio: sólo cuentas de Super Admin o que ya no existen. */
async function sinAdminPropio(equipos) {
  const duenios = (e) => [e.creadoPor, ...(e.administradores ?? [])].filter(Boolean).map(String);
  const [personas, miembros] = await Promise.all([
    Usuario.find({ _id: { $in: [...new Set(equipos.flatMap(duenios))] }, rol: { $ne: 'admin' } }).select('_id').lean(),
    MiembroEquipo.find({ equipo: { $in: equipos.map((e) => e._id) }, estado: 'activo', permisos: 'team.*' }).select('equipo').lean(),
  ]);
  const propias = new Set(personas.map((u) => String(u._id)));
  const conMiembro = new Set(miembros.map((m) => String(m.equipo)));
  return new Set(equipos.filter((e) => !conMiembro.has(String(e._id)) && !duenios(e).some((d) => propias.has(d))).map((e) => String(e._id)));
}

/** Cuentas que administran el equipo desde la organización que lo tiene a cargo. */
export async function gestoresDelEquipo(equipoId) {
  const g = await gestionDelEquipo(equipoId);
  if (!g) return [];
  const [admins, miembros] = await Promise.all([
    adminsDeLaOrganizacion(g.organizacion),
    MiembroOrganizacion.find({ organizacion: g.organizacion, estado: 'activo' }).select('usuarioId rol roles permisos').lean(),
  ]);
  const conPermiso = miembros.filter((m) => orgPermissionImplies(mergeOrgPermissions(rolesDe(m), m.permisos ?? []), 'teams.manage'));
  return [...new Set([...admins, ...conPermiso.map((m) => m.usuarioId)].map(String))];
}

const avisarOrganizacion = (organizacion, entidadId, titulo, mensaje, excluir = []) =>
  avisarSinBloquear(async () => crear(await adminsDeLaOrganizacion(organizacion), {
    tipo: 'afiliacion-resuelta', titulo: titulo.slice(0, 160), mensaje, link: '/equipos', app: 'organizaciones', entidad: 'afiliacion', entidadId, excluir,
  }));

/** El equipo la prende o la apaga. La organización sólo puede soltarlo. */
export async function cambiarGestion({ id, lado, activa, uid, rol }) {
  const a = await Afiliacion.findById(id).lean();
  if (!a?.equipo) throw new AfiliacionError(404, 'No encontramos esa afiliación.');
  const delEquipo = lado === 'afiliado';
  if (activa && !delEquipo) throw new AfiliacionError(403, 'Lo tiene que activar quien administra el equipo.');
  const permitido = delEquipo
    ? await hasTeamPermission({ equipoId: String(a.equipo), usuarioId: uid, rolGlobal: rol, permission: 'team.*' })
    : await esAdminDeOrganizacion({ organizacionId: String(a.organizacion), usuarioId: uid, rolGlobal: rol });
  if (!permitido) throw new AfiliacionError(403, 'Sólo quien administra puede hacer esto.');

  const equipo = await Equipo.findById(a.equipo).select('nombre creadoPor administradores').lean();
  if (!equipo) throw new AfiliacionError(404, 'No encontramos el equipo.');
  // Repetir el pedido no reinicia la fecha ni vuelve a avisar.
  if (a.estado === 'activa' && !!a.gestion?.activa === activa) return;
  const origen = activa && (await sinAdminPropio([equipo])).size ? 'overtime' : 'equipo';
  let cambiada;
  try {
    cambiada = await Afiliacion.findOneAndUpdate(
      { _id: id, estado: 'activa' },
      { $set: activa ? { gestion: prendida(origen, uid) } : { ...APAGADA, 'gestion.hasta': new Date() } },
      { new: true },
    );
  } catch (error) {
    if (error?.code === 11000) throw new AfiliacionError(409, `${YA_TIENE} Sacale el permiso primero.`);
    throw error;
  }
  if (!cambiada) throw new AfiliacionError(409, 'Esa afiliación ya había terminado. Actualizá la página.');
  if (delEquipo) {
    avisarOrganizacion(a.organizacion, a._id,
      activa ? `Ahora administrás ${equipo.nombre}` : `Ya no administrás ${equipo.nombre}`,
      activa ? 'Podés cargar sus datos, su plantel y sus entrenamientos desde Equipos.' : 'El equipo sigue afiliado a tu organización.', [uid]);
  }
}

/**
 * El equipo tiene admin nuevo: si lo había asignado Overtime, la organización deja de administrarlo.
 * La que eligió el propio equipo no se toca. Devuelve la afiliación, para `avisarTraspaso`.
 */
export async function apagarPorAdminPropio({ equipoId, usuarioId, session = null }) {
  if (await Usuario.exists({ _id: usuarioId, rol: 'admin' }).session(session)) return null;
  return Afiliacion.findOneAndUpdate(
    { equipo: equipoId, estado: 'activa', 'gestion.activa': true, 'gestion.origen': 'overtime' },
    { $set: { ...APAGADA, 'gestion.hasta': new Date() } },
    { new: true, session },
  ).lean();
}

/** Se llama con la transacción ya confirmada. */
export function avisarTraspaso(a) {
  if (!a) return;
  avisarSinBloquear(async () => {
    const equipo = await Equipo.findById(a.equipo).select('nombre').lean();
    avisarOrganizacion(a.organizacion, a._id, `${equipo?.nombre ?? 'Un equipo'} ya tiene quien lo administre`,
      'Dejaste de administrarlo. Sigue afiliado, y si necesita ayuda te puede devolver el permiso.');
  });
}

/** Los equipos que administra una organización. */
export async function equiposQueGestiona({ organizacion, uid, rol }) {
  if (!(await hasOrgPermission({ organizacionId: organizacion, usuarioId: uid, rolGlobal: rol, permission: 'teams.manage' }))) {
    throw new AfiliacionError(403, 'No tenés permiso para administrar los equipos de esta organización.');
  }
  const filas = await Afiliacion.find({ organizacion, estado: 'activa', 'gestion.activa': true })
    .select('equipo gestion').populate('equipo', 'nombre escudo descripcion').lean();
  const con = filas.filter((f) => f.equipo);
  const ahora = new Date();
  const planteles = await JugadorEquipo.aggregate([
    { $match: {
      equipo: { $in: con.map((f) => f.equipo._id) }, estado: 'aceptado',
      $and: [{ $or: [{ desde: null }, { desde: { $lte: ahora } }] }, { $or: [{ hasta: null }, { hasta: { $gte: ahora } }] }],
    } },
    { $group: { _id: { equipo: '$equipo', jugador: '$jugador' } } },
    { $group: { _id: '$_id.equipo', n: { $sum: 1 } } },
  ]);
  const jugadores = new Map(planteles.map((p) => [String(p._id), p.n]));
  return con.map((f) => ({
    _id: f.equipo._id,
    nombre: f.equipo.nombre,
    escudo: f.equipo.escudo ?? '',
    descripcion: f.equipo.descripcion ?? '',
    jugadores: jugadores.get(String(f.equipo._id)) ?? 0,
    afiliacion: f._id,
    // Sin admin propio: la organización le puede buscar uno.
    sinAdmin: f.gestion.origen === 'overtime',
  })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

/** Para Overtime: equipos sin admin propio y, si ya tienen, la organización que los administra. */
export async function equiposSinAdmin() {
  const [equipos, filas] = await Promise.all([
    Equipo.find({ nombre: SIN_EQUIPOS_DE_COLOR }).select('nombre escudo pais creadoPor administradores').sort({ nombre: 1 }).lean(),
    Afiliacion.find({ equipo: { $ne: null }, estado: 'activa', 'gestion.activa': true }).select('equipo organizacion').populate('organizacion', 'nombre').lean(),
  ]);
  const libres = await sinAdminPropio(equipos);
  const aCargo = new Map(filas.map((f) => [String(f.equipo), { afiliacion: f._id, nombre: f.organizacion?.nombre ?? 'Una organización' }]));
  return equipos.filter((e) => libres.has(String(e._id)))
    .map((e) => ({ _id: e._id, nombre: e.nombre, escudo: e.escudo ?? '', pais: e.pais ?? '', gestion: aCargo.get(String(e._id)) ?? null }));
}

/** Overtime le da a una organización equipos sin admin propio. Si no estaban afiliados, los afilia. */
export async function asignar({ organizacion, equipos, uid }) {
  const org = await Organizacion.findOne({ _id: organizacion, activa: { $ne: false } }).select('nombre').lean();
  if (!org) throw new AfiliacionError(404, 'No encontramos la organización.');
  const docs = await Equipo.find({ _id: { $in: equipos } }).select('nombre creadoPor administradores').lean();
  const libres = await sinAdminPropio(docs);
  const asignados = [];
  const rechazados = [];
  for (const e of docs) {
    const rechazar = (motivo) => rechazados.push({ _id: e._id, nombre: e.nombre, motivo });
    if (!libres.has(String(e._id))) { rechazar('Tiene su propio administrador: lo activa él desde DT.'); continue; }
    const clave = `${organizacion}:${e._id}`;
    const ahora = new Date();
    try {
      const actual = await Afiliacion.findOne({ clave, vigente: true }).select('gestion').lean();
      if (actual?.gestion?.activa) { rechazar('Ya lo administra esta organización.'); continue; }
      const gestion = prendida('overtime', uid);
      if (actual) {
        await Afiliacion.updateOne({ _id: actual._id }, [
          { $set: {
            respondidaPor: { $cond: [{ $eq: ['$estado', 'pendiente'] }, uid, '$respondidaPor'] },
            respondidaEn: { $cond: [{ $eq: ['$estado', 'pendiente'] }, ahora, '$respondidaEn'] },
            estado: 'activa', vigente: true, gestion,
          } },
        ]);
      } else {
        await Afiliacion.create({
          organizacion, equipo: e._id, clave, estado: 'activa', iniciadaPor: 'organizacion',
          pedidaPor: uid, vence: ahora, respondidaPor: uid, respondidaEn: ahora, gestion,
        });
      }
      asignados.push({ _id: e._id, nombre: e.nombre });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      rechazar(YA_TIENE);
    }
  }
  if (asignados.length) {
    avisarOrganizacion(organizacion, null,
      asignados.length === 1 ? `Ahora administrás ${asignados[0].nombre}` : `Ahora administrás ${asignados.length} equipos más`,
      'Cargá su plantel y sus entrenamientos desde Equipos, e invitá a quien los vaya a administrar.', [uid]);
  }
  return { asignados, rechazados };
}
