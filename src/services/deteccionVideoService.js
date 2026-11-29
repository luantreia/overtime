/**
 * Detección del partido de un video suelto a partir de su título.
 *
 * Pensado para títulos tipo World Dodgeball Federation:
 *   "Canada vs Wales [Part 1] Foam Men / Dodgeball World Championships 2024"
 *   "Australia vs Canada / Semi Final - Foam Mixed / Dodgeball World Championships 2024"
 *
 * Nunca vincula solo: devuelve una sugerencia que una persona confirma en Overtime-Admin.
 */

/** minúsculas, sin acentos ni signos. Puro. */
export const normalizar = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Inglés (y variantes mal escritas) → nombre normalizado como está cargado en Overtime. */
const ALIAS = {
  'united states': 'usa', 'united states of america': 'usa', us: 'usa', 'estados unidos': 'usa',
  england: 'inglaterra', ireland: 'irlanda', 'northern ireland': 'irlanda del norte', scotland: 'escocia', wales: 'gales',
  netherlands: 'paises bajos', netherland: 'paises bajos', holland: 'paises bajos', holanda: 'paises bajos',
  belgium: 'belgica', czechia: 'republica checa', 'czech republic': 'republica checa', chequia: 'republica checa',
  germany: 'alemania', france: 'francia', spain: 'espana', sweden: 'suecia', switzerland: 'suiza', italy: 'italia',
  hungary: 'hungria', ukraine: 'ucrania', 'ivory coast': 'costa de marfil', 'cote d ivoire': 'costa de marfil',
  'new zealand': 'nueva zelanda', japan: 'japon', malaysia: 'malasia', denmark: 'dinamarca', egypt: 'egipto',
  croatia: 'croacia', columbia: 'colombia', brazil: 'brasil', poland: 'polonia', 'south africa': 'sudafrica',
  'great britain': 'gran bretana', slovakia: 'eslovaquia', slovenia: 'eslovenia', norway: 'noruega', finland: 'finlandia',
};
export const canonico = (s) => {
  const n = normalizar(s);
  return ALIAS[n] || n;
};

const MATERIAL = { foam: 'Foam', cloth: 'Cloth' };
const CATEGORIA = { men: 'Masculino', mens: 'Masculino', male: 'Masculino', open: 'Masculino', women: 'Femenino', womens: 'Femenino', female: 'Femenino', mixed: 'Mixto', mix: 'Mixto' };
const RONDAS = [
  [/bronze|3rd place|third place/i, 'tercer_puesto'],
  [/semi\s*-?\s*final/i, 'semifinal'],
  [/quarter\s*-?\s*final/i, 'cuartos'],
  [/round of 16|octavos/i, 'octavos'],
  [/\bgold\b|grand final|\bfinal\b/i, 'final'],
];

/**
 * Título → { equipos: [a, b], material, categoria, etapa, parte, nota, anio } (campos null si no salen).
 * Puro.
 */
export function parsearTitulo(titulo) {
  const t = String(titulo || '');
  const r = { equipos: null, material: null, categoria: null, etapa: null, parte: null, nota: null, anio: null };
  const anio = t.match(/\b(20\d\d)\b/);
  if (anio) r.anio = Number(anio[1]);
  const parte = t.match(/[[(]\s*part\s*(\d+)\s*[\])]/i);
  if (parte) r.parte = Number(parte[1]);
  const notas = [...t.matchAll(/[[(]([^\])]+)[\])]/g)].map((m) => m[1].trim()).filter((n) => !/^part\s*\d+$/i.test(n));
  if (notas.length) r.nota = notas.join(' · ');

  const sinNotas = t.replace(/[[(][^\])]*[\])]/g, ' / ');
  // "Material Categoría": la categoría puede venir mal ("Mixed Women") → si hay dos categorías distintas, no se adivina.
  const mc = [...sinNotas.matchAll(/\b(foam|cloth)\b\s+([a-z]+)/gi)];
  if (mc.length) {
    r.material = MATERIAL[mc[0][1].toLowerCase()];
    r.categoria = CATEGORIA[mc[0][2].toLowerCase()] || null;
  } else {
    const cats = [...new Set([...sinNotas.matchAll(/\b(mens?|womens?|mixed)\b/gi)].map((m) => CATEGORIA[m[1].toLowerCase()]))];
    if (cats.length === 1) r.categoria = cats[0];
  }
  for (const [rx, etapa] of RONDAS) if (rx.test(sinNotas.replace(/dodgeball world championships?/i, ''))) { r.etapa = etapa; break; }

  const vs = sinNotas.match(/^\s*(.+?)\s+vs\.?\s+(.+?)(?:\s*\/|\s{2,}|\s+(?:foam|cloth)\b|$)/i);
  if (vs) r.equipos = [vs[1].trim(), vs[2].trim()];
  return r;
}

/**
 * ¿El nombre del equipo de Overtime corresponde al del título? Sólo igualdad tras alias: aceptar
 * coincidencias parciales hacía caer "Ireland" en "Irlanda del Norte". Un nombre nuevo se resuelve
 * sumándolo a ALIAS. Puro.
 */
export const mismoEquipo = (nombreOvertime, delTitulo) => {
  const a = canonico(nombreOvertime);
  return Boolean(a) && a === canonico(delTitulo);
};

/**
 * Elige entre partidos candidatos (ya filtrados por modalidad/categoría/año), poblados con
 * equipoLocal/equipoVisitante. → { estado, partidos } con estado 'partido' | 'ambiguo' | 'sinPartido'.
 * Puro.
 */
export function elegirPartido(parse, partidos, { conVideo = new Set() } = {}) {
  if (!parse.equipos) return { estado: 'sinPartido', partidos: [] };
  const [a, b] = parse.equipos;
  let cand = partidos.filter((p) => {
    const l = p.equipoLocal?.nombre;
    const v = p.equipoVisitante?.nombre;
    return (mismoEquipo(l, a) && mismoEquipo(v, b)) || (mismoEquipo(l, b) && mismoEquipo(v, a));
  });
  if (cand.length > 1 && parse.etapa) {
    const porEtapa = cand.filter((p) => p.etapa === parse.etapa);
    if (porEtapa.length) cand = porEtapa;
  }
  if (cand.length > 1) {
    // Si sólo uno no tiene video todavía, es el candidato natural.
    const libres = cand.filter((p) => !conVideo.has(String(p._id)));
    if (libres.length === 1) return { estado: 'partido', partidos: [libres[0], ...cand.filter((p) => p !== libres[0])] };
  }
  if (cand.length === 1) return { estado: 'partido', partidos: cand };
  if (cand.length > 1) return { estado: 'ambiguo', partidos: cand };
  return { estado: 'sinPartido', partidos: [] };
}
