// utils/lugarPartido.js

const id = (x) => String(x?._id ?? x ?? '');
/** Dónde se juega, para comparar: la sede o, si no está cargada, el lugar escrito. '' si no se sabe. */
export const claveLugar = (x) => (x?.sede ? id(x.sede) : String(x?.ubicacion ?? '').trim().toLowerCase());
export const enOtraSede = (a, b) => !!claveLugar(a) && !!claveLugar(b) && claveLugar(a) !== claveLugar(b);
/**
 * Un equipo puede tener masculino y femenino jugando a la vez: son otras personas. En los demás casos
 * (la misma categoría, mixto, libre o sin cargar) puede haber gente en común.
 */
export const compartenGente = (a, b) => ![a?.categoria, b?.categoria].every((c) => c === 'Masculino' || c === 'Femenino') || a.categoria === b.categoria;
export const mismaJornada = (a, b) => !!a?.actividad && id(a.actividad) === id(b?.actividad);
