// services/actividadesService.js
//
// Quién carga actividades y con qué datos, para las de una vez y las de todas las semanas.
// Cada organización maneja las suyas (`events.create`, igual que crear competencias); el admin de
// Overtime, todas. Los horarios de entrenamiento de un equipo no pasan por acá.
import mongoose from 'mongoose';
import Actividad from '../models/Actividad/Actividad.js';
import Partido from '../models/Partido/Partido.js';
import Sede from '../models/Sede/Sede.js';
import { hasOrgPermission } from './orgPermissionService.js';
import { DIAS_SEMANA, esHora } from '../utils/horarioSemanal.js';

const error = (status, mensaje) => Object.assign(new Error(mensaje), { status });

const COMUNES = ['nombre', 'tipo', 'sede', 'ubicacion', 'abiertoA', 'permiteEspectadores', 'descripcion', 'visibilidadPublica'];
const CAMPOS = {
  unica: [...COMUNES, 'fechaInicio', 'fechaFin'],
  semanal: [...COMUNES, 'diaSemana', 'horaInicio', 'horaFin', 'activa'],
};
const OBLIGATORIOS = {
  unica: ['nombre', 'tipo', 'fechaInicio', 'fechaFin'],
  semanal: ['nombre', 'tipo', 'diaSemana', 'horaInicio', 'horaFin'],
};
const TEXTOS = { nombre: 100, ubicacion: 200, descripcion: 1000 };
// `entrenamiento` queda afuera a propósito: es de los equipos.
const TIPOS = Actividad.schema.path('tipo').enumValues;
const ABIERTO_A = Actividad.schema.path('abiertoA').enumValues;
const esId = (v) => typeof v === 'string' && mongoose.isObjectIdOrHexString(v);

export const puedeCargar = (user, organizacionId) =>
  hasOrgPermission({ organizacionId, usuarioId: user?.uid, rolGlobal: user?.rol, permission: 'events.create' });

/** Lo oculto lo ve sólo quien lo administra: una por una, o todas las de su organización. */
export async function visiblesPara(user, organizacionId) {
  if (user.rol === 'admin' || (organizacionId && await puedeCargar(user, organizacionId))) return {};
  return { $or: [{ visibilidadPublica: { $ne: false } }, { creadoPor: user.uid }, { administradores: user.uid }] };
}

async function datosValidos(body, que, actual = null) {
  const datos = {};
  for (const campo of CAMPOS[que]) if (body?.[campo] !== undefined) datos[campo] = body[campo];

  for (const [campo, max] of Object.entries(TEXTOS)) {
    if (datos[campo] === undefined) continue;
    if (typeof datos[campo] !== 'string') throw error(400, 'Hay un dato con un formato que no reconocemos');
    datos[campo] = datos[campo].trim();
    if (datos[campo].length > max) throw error(400, `El texto es demasiado largo (máximo ${max} caracteres)`);
  }
  for (const campo of ['permiteEspectadores', 'visibilidadPublica', 'activa']) {
    if (datos[campo] !== undefined && typeof datos[campo] !== 'boolean') throw error(400, 'Hay un dato con un formato que no reconocemos');
  }
  const total = { ...Object.fromEntries(CAMPOS[que].map((c) => [c, actual?.[c]])), ...datos };
  if (OBLIGATORIOS[que].some((c) => !total[c])) throw error(400, 'Faltan datos obligatorios');
  if (datos.tipo !== undefined && !TIPOS.includes(datos.tipo)) throw error(400, 'Ese tipo de actividad no existe');
  if (datos.abiertoA !== undefined && !ABIERTO_A.includes(datos.abiertoA)) throw error(400, 'Elegí quién puede ir');

  if (que === 'semanal') {
    if (!DIAS_SEMANA.includes(total.diaSemana)) throw error(400, 'Elegí un día de la semana');
    if (!esHora(total.horaInicio) || !esHora(total.horaFin)) throw error(400, 'Revisá los horarios');
    if (total.horaInicio === total.horaFin) throw error(400, 'El fin tiene que ser distinto del inicio');
  } else {
    const [inicio, fin] = [new Date(total.fechaInicio), new Date(total.fechaFin)];
    if (Number.isNaN(+inicio) || Number.isNaN(+fin)) throw error(400, 'Revisá las fechas');
    if (fin <= inicio) throw error(400, 'El fin tiene que ser después del inicio');
  }

  if (datos.sede !== undefined) {
    datos.sede = datos.sede || null;
    if (datos.sede && String(actual?.sede) !== String(datos.sede) && !(esId(datos.sede) && await Sede.exists({ _id: datos.sede }))) {
      throw error(400, 'No encontramos esa sede');
    }
  }
  return datos;
}

/** La organización de la actividad. Sólo el admin de Overtime puede cambiarla o dejarla sin ninguna. */
function organizacionDe(body, user) {
  const org = body?.organizacion || null;
  if (org && !esId(org)) throw error(400, 'No encontramos la organización');
  if (!org && user.rol !== 'admin') throw error(403, 'Elegí para qué organización es');
  return org;
}

export async function crear(Modelo, que, body, user) {
  const organizacion = organizacionDe(body, user);
  if (user.rol !== 'admin' && !(await puedeCargar(user, organizacion))) throw error(403, 'No tenés permisos para cargar actividades de esta organización');
  const datos = await datosValidos(body, que);
  return Modelo.create({ ...datos, organizacion, creadoPor: user.uid, administradores: [user.uid] });
}

/** Trae la actividad si la persona la maneja. Las de un equipo no existen para esta vía. */
async function traer(Modelo, que, id, user) {
  const a = await Modelo.findOne({ _id: id, ...(que === 'semanal' ? { equipo: null } : {}) });
  if (!a) throw error(404, 'Actividad no encontrada');
  if (user.rol !== 'admin' && !(a.organizacion && await puedeCargar(user, String(a.organizacion)))) {
    throw error(403, 'No tenés permisos para cambiar esta actividad');
  }
  return a;
}

export async function actualizar(Modelo, que, id, body, user) {
  const a = await traer(Modelo, que, id, user);
  a.set(await datosValidos(body, que, a));
  if (user.rol === 'admin' && body?.organizacion !== undefined) a.organizacion = organizacionDe(body, user);
  return a.save();
}

export async function eliminar(Modelo, que, id, user) {
  const a = await traer(Modelo, que, id, user);
  if (que === 'unica' && user.rol !== 'admin' && await Partido.exists({ actividad: a._id })) {
    throw error(409, 'Tiene partidos cargados, así que no se puede eliminar. Podés ocultarla desde Editar.');
  }
  await a.deleteOne();
}
