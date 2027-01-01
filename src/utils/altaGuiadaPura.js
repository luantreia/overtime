// utils/altaGuiadaPura.js
//
// Reglas del alta guiada de ligas, sin base de datos: validar el pedido, ordenar las fases y armar
// el formato. El servicio (services/altaGuiadaService.js) sólo guarda lo que sale de acá.

import { leerReglas } from './movimientosDivision.js';

export const FORMATOS = ['liga', 'liga_playoff', 'grupos_playoff', 'eliminacion'];
export const MAX_EQUIPOS = 64;

const PUNTUACION = { victoria: 3, empate: 1, derrota: 0 };
const DESEMPATE = ['PUNTOS', 'DIF_SETS', 'SETS_FAVOR', 'CARA_A_CARA'];

export class AltaGuiadaError extends Error {
  constructor(status, mensaje, codigo) {
    super(mensaje);
    this.status = status;
    this.codigo = codigo;
  }
}
const invalido = (mensaje, codigo) => { throw new AltaGuiadaError(400, mensaje, codigo); };

const texto = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const fecha = (v) => {
  const d = typeof v === 'string' && v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
const ES_ID = /^[0-9a-f]{24}$/i;
const id = (v) => (typeof v === 'string' && ES_ID.test(v) ? v : null);

/** Deja sólo los campos conocidos, ya limpios. Lanza AltaGuiadaError con un mensaje para mostrar. */
export function leerPedido(body = {}) {
  const competenciaId = id(body.competenciaId);
  let nueva = null;
  if (body.competenciaId && !competenciaId) invalido('La liga elegida no es válida.');
  if (!competenciaId) {
    const c = body.competencia ?? {};
    nueva = {
      organizacion: id(c.organizacion),
      nombre: texto(c.nombre, 120),
      modalidad: c.modalidad,
      categoria: c.categoria,
      tipo: c.tipo === 'torneo' ? 'torneo' : 'liga',
    };
    if (!nueva.organizacion) invalido('Falta la organización.');
    if (!nueva.nombre) invalido('Ponele un nombre a la liga.');
    if (!['Foam', 'Cloth'].includes(nueva.modalidad)) invalido('Elegí Foam o Cloth.');
    if (!['Masculino', 'Femenino', 'Mixto', 'Libre'].includes(nueva.categoria)) invalido('Elegí la categoría.');
  }

  const nombre = texto(body.temporada?.nombre, 60);
  const fechaInicio = fecha(body.temporada?.fechaInicio);
  const fechaFin = fecha(body.temporada?.fechaFin);
  if (!nombre) invalido('Ponele un nombre a la temporada.');
  if (!fechaInicio) invalido('Elegí cuándo empieza.');
  if (body.temporada?.fechaFin && !fechaFin) invalido('La fecha de fin no es válida.');
  if (fechaFin && fechaFin < fechaInicio) invalido('La fecha de fin no puede ser anterior al comienzo.');

  const copiarDe = id(body.copiarDe);
  if (body.copiarDe && !copiarDe) invalido('La temporada a repetir no es válida.');
  if (copiarDe && !competenciaId) invalido('Sólo se puede repetir una temporada de la misma liga.');
  if (!copiarDe && !FORMATOS.includes(body.formato)) invalido('Elegí cómo se juega.');

  if (!Array.isArray(body.equipos)) invalido('Falta la lista de equipos.');
  if (body.equipos.length > MAX_EQUIPOS) invalido(`Se pueden cargar hasta ${MAX_EQUIPOS} equipos.`);
  const equipos = body.equipos.map((e) => ({ equipo: id(e?.equipo), zona: texto(e?.zona, 40) || null }));
  if (equipos.some((e) => !e.equipo)) invalido('Hay un equipo que no es válido.');
  if (new Set(equipos.map((e) => e.equipo)).size !== equipos.length) invalido('Hay un equipo repetido.');

  const clasifican = Number(body.clasifican ?? 0);
  if (!Number.isInteger(clasifican) || clasifican < 0 || clasifican > MAX_EQUIPOS) invalido('La cantidad que clasifica no es válida.');

  // Con divisiones se elige si el año es un solo torneo o Apertura y Clausura, y quién sube y baja.
  const torneos = body.torneos ?? 1;
  if (![1, 2].includes(torneos)) invalido('Elegí un torneo en el año, o Apertura y Clausura.');
  const conReglas = !copiarDe && body.formato === 'liga';

  return {
    competenciaId,
    nueva,
    temporada: { nombre, fechaInicio, ...(fechaFin ? { fechaFin } : {}) },
    copiarDe,
    formato: copiarDe ? null : body.formato,
    clasifican,
    torneos: conReglas ? torneos : 1,
    movimientos: conReglas && body.movimientos ? leerReglas(body.movimientos) : null,
    equipos,
    generarFixture: body.generarFixture === true,
  };
}

const ES_TABLA = (f) => f.tipo === 'liga' || f.tipo === 'grupo';

/**
 * Orden real de juego. Hay temporadas cargadas con todas las fases en orden 0, o con el playoff
 * antes que la fase regular: la primera tabla siempre abre, y con el mismo número el playoff va después.
 */
export function ordenarFases(fases = []) {
  const orden = [...fases].sort((a, b) =>
    (a.orden ?? 0) - (b.orden ?? 0) || Number(a.tipo === 'playoff') - Number(b.tipo === 'playoff'));
  const primera = orden.findIndex(ES_TABLA);
  if (primera > 0) orden.unshift(...orden.splice(primera, 1));
  return orden;
}

/** Fases nuevas de un formato simple. `destino` y `origen` son posiciones dentro de la lista. */
export function fasesDeFormato(formato, clasifican, { torneos = 1, movimientos = null } = {}) {
  const tabla = (nombre, tipo) => ({
    nombre, tipo,
    configuracion: { puntuacion: PUNTUACION, criteriosDesempate: DESEMPATE },
    ...(tipo === 'grupo' ? { numeroClasificados: clasifican } : {}),
  });
  if (formato === 'eliminacion') return [{ nombre: 'Playoffs', tipo: 'playoff' }];
  if (formato === 'liga') {
    return (torneos === 2 ? ['Apertura', 'Clausura'] : ['Fase Regular']).flatMap((nombre, i) => {
      const liga = tabla(nombre, 'liga');
      if (!movimientos) return [liga];
      liga.configuracion.movimientos = movimientos;
      if (!movimientos.promocion) return [liga];
      // Cada torneo tiene su promoción: la que lo nombra como origen.
      return [liga, { nombre: torneos === 2 ? `Promoción ${nombre}` : 'Promoción', tipo: 'promocion', origenA: i * 2 }];
    });
  }
  return [
    { ...tabla(formato === 'grupos_playoff' ? 'Fase de grupos' : 'Fase Regular', formato === 'grupos_playoff' ? 'grupo' : 'liga'), clasifican, destino: 1 },
    { nombre: 'Playoffs', tipo: 'playoff', origenA: 0 },
  ];
}

/** Las fases de una temporada anterior, listas para crear de nuevo. No copia fechas, estado ni equipos. */
export function fasesCopiadas(fases, clasifican = 0) {
  const orden = ordenarFases(fases);
  const lugar = new Map(orden.map((f, i) => [String(f._id), i]));
  const pos = (ref) => (ref ? lugar.get(String(ref)) : undefined);
  const copia = orden.map((f) => {
    const { progresion, ...configuracion } = f.configuracion ?? {};
    const { destinoGanadores, destinoPerdedores, ...resto } = progresion ?? {};
    return {
      nombre: f.nombre,
      tipo: f.tipo,
      descripcion: f.descripcion,
      configuracion: { ...configuracion, progresion: resto },
      ...(f.tipo === 'grupo' ? { numeroClasificados: f.numeroClasificados ?? 0 } : {}),
      destino: pos(destinoGanadores),
      destinoPerdedores: pos(destinoPerdedores),
      origenA: pos(f.faseOrigenA),
      origenB: pos(f.faseOrigenB),
    };
  });
  // "Cuántos pasan" sólo se pregunta cuando a la tabla le sigue un playoff.
  if (clasifican > 0 && preguntaClasificados(orden)) {
    copia[0].clasifican = clasifican;
    copia[0].destino = 1;
    if (copia[0].tipo === 'grupo') copia[0].numeroClasificados = clasifican;
  }
  return copia;
}

export const preguntaClasificados = (fasesOrdenadas) =>
  fasesOrdenadas.length > 1 && ES_TABLA(fasesOrdenadas[0]) && fasesOrdenadas[1].tipo === 'playoff';

/** Revisa el reparto en zonas contra la fase que abre la temporada. */
export function validarZonas(tipoPrimeraFase, equipos) {
  if (!['liga', 'grupo'].includes(tipoPrimeraFase)) return;
  const conZona = equipos.filter((e) => e.zona).length;
  if (tipoPrimeraFase === 'grupo' && conZona < equipos.length) invalido('Hay equipos sin grupo.', 'FALTA_ZONA');
  if (conZona > 0 && conZona < equipos.length) invalido('Hay equipos sin división.', 'FALTA_ZONA');
}

/** Con el fixture en juego, una zona de un solo equipo quedaría sin partidos y nadie se enteraría. */
export function validarParaFixture(equipos) {
  if (equipos.length < 2) invalido('Para armar los partidos hacen falta al menos 2 equipos ya inscriptos.', 'POCOS_EQUIPOS');
  const porZona = new Map();
  for (const e of equipos) porZona.set(e.zona, (porZona.get(e.zona) ?? 0) + 1);
  for (const [zona, n] of porZona) {
    if (n < 2) invalido(`En ${zona} hay un solo equipo inscripto: no tendría contra quién jugar.`, 'ZONA_SOLA');
  }
}
