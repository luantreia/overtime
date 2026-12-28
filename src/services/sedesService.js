import mongoose from 'mongoose';
import Sede from '../models/Sede/Sede.js';
import Partido from '../models/Partido/Partido.js';
import Actividad from '../models/Actividad/Actividad.js';
import ActividadRecurrente from '../models/Actividad/ActividadRecurrente.js';
import Entrenamiento from '../models/Equipo/Entrenamiento.js';
import SolicitudEdicion from '../models/SolicitudEdicion.js';
import { diaEnZona, ZONA_POR_DEFECTO } from '../utils/horarioSemanal.js';

/** Todo lo que apunta a una sede. Si se suma un modelo con `sede`, va acá: lo usan el conteo, unir y eliminar. */
const USAN_SEDE = {
  partidos: Partido,
  actividades: Actividad,
  recurrentes: ActividadRecurrente,
  entrenamientos: Entrenamiento,
};
const CLAVES = Object.keys(USAN_SEDE);
const enCero = () => Object.fromEntries(CLAVES.map((c) => [c, 0]));
const error = (status, mensaje) => Object.assign(new Error(mensaje), { status });

/** Cuántos partidos, actividades y entrenamientos tiene cada sede: { [sedeId]: { partidos, … } }. Sin id, todas. */
export async function usoDeSedes(sedeId = null) {
  const match = sedeId ? new mongoose.Types.ObjectId(String(sedeId)) : { $ne: null };
  const grupos = await Promise.all(
    CLAVES.map((c) => USAN_SEDE[c].aggregate([{ $match: { sede: match } }, { $group: { _id: '$sede', n: { $sum: 1 } } }]))
  );
  const uso = {};
  grupos.forEach((filas, i) => filas.forEach((f) => { (uso[String(f._id)] ??= enCero())[CLAVES[i]] = f.n; }));
  return uso;
}

export const usoDeSede = async (sedeId) => (await usoDeSedes(sedeId))[String(sedeId)] ?? enCero();

/**
 * Une una sede repetida con la que queda: mueve todo lo que la usa, completa los datos que le falten
 * al destino y borra la repetida. Mueve en bloque a propósito: no cambia resultados ni ratings, así
 * que no tiene que pasar por los hooks de Partido.
 */
export async function unirSedes(origenId, destinoId) {
  if (String(origenId) === String(destinoId)) throw error(400, 'Elegí otra sede: no se puede unir con ella misma.');
  const session = await mongoose.startSession();
  try {
    let resultado;
    await session.withTransaction(async () => {
      const origen = await Sede.findById(origenId).session(session);
      const destino = await Sede.findById(destinoId).session(session);
      if (!origen || !destino) throw error(404, 'Sede no encontrada');

      const movidos = enCero();
      for (const c of CLAVES) {
        const r = await USAN_SEDE[c].updateMany({ sede: origen._id }, { $set: { sede: destino._id } }, { session });
        movidos[c] = r.modifiedCount;
      }
      await SolicitudEdicion.updateMany(
        { tipo: 'sede-reclamar', entidad: origen._id, estado: 'pendiente' },
        { $set: { entidad: destino._id } },
        { session }
      );

      if (!destino.direccion) destino.direccion = origen.direccion;
      if (destino.coordenadas?.lat == null && origen.coordenadas?.lat != null) {
        destino.coordenadas = { lat: origen.coordenadas.lat, lng: origen.coordenadas.lng };
      }
      destino.canchas = [...new Set([...destino.canchas, ...origen.canchas])];
      // El dueño del destino manda; si no tenía, hereda el de la repetida.
      if (!destino.organizacion && !destino.equipo) {
        destino.organizacion = origen.organizacion;
        destino.equipo = origen.equipo;
      }
      const clave = (c) => `${c.tipo}:${c.equipo ?? c.organizacion}`;
      const deDuenio = new Set([`equipo:${destino.equipo}`, `organizacion:${destino.organizacion}`]);
      const compartida = new Map();
      for (const c of [...destino.compartidaCon, ...origen.compartidaCon]) {
        const k = clave(c);
        if (deDuenio.has(k)) continue;
        const previa = compartida.get(k);
        compartida.set(k, {
          tipo: c.tipo, equipo: c.equipo, organizacion: c.organizacion,
          usos: [...new Set([...(previa?.usos ?? []), ...c.usos])],
        });
      }
      destino.compartidaCon = [...compartida.values()];
      await destino.save({ session });
      await origen.deleteOne({ session });
      resultado = { sede: destino.toObject(), movidos };
    });
    return resultado;
  } finally {
    await session.endSession();
  }
}

/**
 * Deja lista la sede de un partido que llega en `datos` (crear o editar) y devuelve sólo los campos
 * a guardar. Con sede, el texto `ubicacion` copia su nombre: varias pantallas muestran sólo el texto.
 * `actual` es el partido que se está editando.
 */
export async function lugarDePartido(datos, actual = {}) {
  const trae = (c) => Object.prototype.hasOwnProperty.call(datos, c);
  if (!trae('sede') && !trae('cancha')) return {};
  const id = trae('sede') ? datos.sede?._id ?? datos.sede : actual.sede;
  const cancha = (trae('cancha') ? String(datos.cancha ?? '').trim() : actual.cancha) || null;
  if (!id) return { ...(trae('sede') ? { sede: null } : {}), cancha };

  if (!mongoose.isValidObjectId(id)) throw error(400, 'La sede elegida no es válida');
  const sede = await Sede.findById(id).select('nombre canchas').lean();
  if (!sede) throw error(400, 'La sede elegida ya no existe');
  const existe = !cancha || !sede.canchas?.length || sede.canchas.includes(cancha);
  if (!existe && trae('cancha')) throw error(400, `La cancha "${cancha}" no pertenece a ${sede.nombre}`);
  // Al cambiar sólo la sede, la cancha anterior no se arrastra si no es de la nueva.
  return { sede: sede._id, cancha: existe ? cancha : null, ...(trae('sede') ? { ubicacion: sede.nombre } : {}) };
}

// --- Partidos con la sede escrita como texto (sin vincular) ---

const GENERICAS = new Set(['club', 'social', 'deportivo', 'atletico', 'polideportivo', 'municipal', 'parroquia', 'y', 'e', 'de', 'del', 'la', 'el', 'los', 'las', 'n', 'nro', 'dr', 'av', 'avenida', 'caba', 'ciudad', 'autonoma', 'buenos', 'aires', 'argentina']);
const palabras = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p && !GENERICAS.has(p));

/**
 * Sede que corresponde a un texto escrito a mano, o null si no hay una sola clara. Todas las palabras
 * propias del texto tienen que estar en el nombre (o, si no, en nombre + dirección) de la sede.
 */
export function sugerirSede(texto, sedes) {
  const buscadas = [...new Set(palabras(texto))];
  if (!buscadas.length || buscadas.every((p) => /^\d+$/.test(p))) return null;
  for (const campos of [['nombre'], ['nombre', 'direccion']]) {
    const hay = sedes.filter((s) => {
      const tiene = new Set(palabras(campos.map((c) => s[c]).join(' ')));
      return buscadas.every((p) => tiene.has(p));
    });
    if (hay.length === 1) return String(hay[0]._id);
    if (hay.length > 1) return null;
  }
  return null;
}

/** Reconoce una sede por cómo la escribieron: nombre exacto o, si no, la única que coincide. */
const buscadorDeSede = (sedes) => {
  const porNombre = new Map(sedes.map((s) => [s.nombre.trim().toLowerCase(), String(s._id)]));
  return (texto) => porNombre.get(String(texto ?? '').trim().toLowerCase()) ?? sugerirSede(texto, sedes);
};
export const sedePorTexto = async (texto) => buscadorDeSede(await Sede.find().select('nombre direccion').lean())(texto);

/** Cómo se llama hacia afuera una actividad recurrente: las de un equipo dicen de quién son. */
export const nombrePublico = (r) => (r.equipo?.nombre ? `Entrenamiento de ${r.equipo.nombre}` : r.nombre);

/**
 * Qué pasa todas las semanas en cada sede, para mostrar en Public sin sesión:
 *  - `abiertas`: actividades públicas y entrenamientos que el equipo abrió a gente nueva, con su horario;
 *  - `cerrada`: hay algo fijo pero no es abierto (entrena un equipo, o es sólo para una competencia).
 *    De eso no sale nada más: ni qué equipo, ni qué día, ni a qué hora.
 */
export async function actividadPorSede(ahora = new Date()) {
  const hoy = diaEnZona(ahora, ZONA_POR_DEFECTO);
  const [recurrentes, sedes] = await Promise.all([
    ActividadRecurrente.find({
      activa: true,
      $or: [{ equipo: { $ne: null } }, { equipo: null, visibilidadPublica: { $ne: false } }],
    }).select('nombre tipo sede ubicacion equipo abierto hasta diaSemana horaInicio horaFin abiertoA').populate('equipo', 'nombre').lean(),
    Sede.find().select('nombre direccion').lean(),
  ]);
  const porTexto = buscadorDeSede(sedes);
  // Los horarios de entrenamiento guardan el lugar como texto.
  const sedeDe = (r) => (r.sede ? String(r.sede) : porTexto(r.ubicacion));

  const resultado = new Map();
  for (const r of recurrentes) {
    const sede = sedeDe(r);
    if (!sede || (r.hasta && r.hasta < hoy)) continue;
    if (!resultado.has(sede)) resultado.set(sede, { sede, abiertas: [], cerrada: false });
    const actual = resultado.get(sede);
    if (r.tipo === 'entrenamiento' ? !r.abierto : r.abiertoA === 'solo_competencia') actual.cerrada = true;
    else {
      const { _id, tipo, diaSemana, horaInicio, horaFin, abiertoA } = r;
      actual.abiertas.push({ _id, nombre: nombrePublico(r), tipo, diaSemana, horaInicio, horaFin, abiertoA });
    }
  }
  return [...resultado.values()];
}

/** Textos de sede de los partidos sin vincular, agrupados, con la sede sugerida para cada uno. */
export async function textosSinVincular() {
  const [grupos, sedes] = await Promise.all([
    Partido.aggregate([
      { $match: { sede: null, ubicacion: { $type: 'string', $nin: ['', ' '] } } },
      { $group: { _id: '$ubicacion', partidos: { $sum: 1 }, desde: { $min: '$fecha' }, hasta: { $max: '$fecha' } } },
      { $sort: { partidos: -1, _id: 1 } },
    ]),
    Sede.find().select('nombre direccion').lean(),
  ]);
  return grupos.map((g) => ({ texto: g._id, partidos: g.partidos, desde: g.desde, hasta: g.hasta, sugerida: sugerirSede(g._id, sedes) }));
}

/** Vincula a la sede los partidos sin sede que la tienen escrita con ese texto exacto. El texto se conserva. */
export async function vincularTexto(sedeId, texto) {
  if (typeof texto !== 'string' || !texto.trim()) throw error(400, 'Falta el texto a vincular');
  if (!(await Sede.exists({ _id: sedeId }))) throw error(404, 'Sede no encontrada');
  const r = await Partido.updateMany({ sede: null, ubicacion: texto }, { $set: { sede: sedeId } });
  return { partidos: r.modifiedCount };
}
