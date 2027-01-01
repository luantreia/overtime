// utils/movimientosDivision.js
//
// Quién sube, quién baja y quién juega la promoción al terminar un torneo con divisiones. Sin base
// de datos y sin escribir nada: recibe la tabla y las reglas, y dice a dónde va cada equipo y por qué.
// Las reglas están explicadas en .claude/MOTOR_DE_TORNEOS.md.

export const OPCIONES = {
  promocionEmpatada: ['cancha', 'queda_el_de_arriba'],
  cubreBaja: ['perdedor_promocion', 'siguiente_de_abajo', 'nadie'],
  bajaEnCurso: ['pierde_lo_que_falta', 'anula_sus_partidos', 'segun_lo_jugado'],
  entranNuevos: ['cada_torneo', 'inicio_de_anio'],
  divisionNuevos: ['mas_baja', 'organizacion'],
};
export const MAX_MOVIMIENTOS = 8;
export const REGLAS_POR_DEFECTO = {
  descienden: 1, ascienden: 1, promocion: 1,
  ...Object.fromEntries(Object.entries(OPCIONES).map(([campo, [primera]]) => [campo, primera])),
};
const NUMEROS = ['descienden', 'ascienden', 'promocion'];

export class ReglasError extends Error {
  constructor(status, mensaje, codigo) {
    super(mensaje);
    this.status = status;
    this.codigo = codigo;
  }
}

/** Las reglas limpias. Lo que no viene queda como en `base`. */
export function leerReglas(body, base = REGLAS_POR_DEFECTO) {
  const reglas = {};
  for (const campo of NUMEROS) {
    const n = body?.[campo] ?? base[campo];
    if (!Number.isInteger(n) || n < 0 || n > MAX_MOVIMIENTOS) throw new ReglasError(400, `Cada cantidad tiene que ser un número entre 0 y ${MAX_MOVIMIENTOS}.`);
    reglas[campo] = n;
  }
  for (const [campo, opciones] of Object.entries(OPCIONES)) {
    const v = body?.[campo] ?? base[campo];
    if (!opciones.includes(v)) throw new ReglasError(400, `La opción elegida en "${campo}" no es válida.`);
    reglas[campo] = v;
  }
  return reglas;
}

/** "baja 1, suben 2 y hay 1 partido de promoción". */
export function resumenReglas({ descienden: d, ascienden: s, promocion: p }) {
  if (!d && !s && !p) return 'nadie cambia de división';
  return `${d ? `${d === 1 ? 'baja' : 'bajan'} ${d}` : 'no baja nadie directo'}, ${
    s ? `${s === 1 ? 'sube' : 'suben'} ${s}` : 'no sube nadie directo'} y ${
    p ? `${p === 1 ? 'hay 1 partido' : `hay ${p} partidos`} de promoción` : 'no hay promoción'}`;
}

const EN_PALABRAS = {
  promocionEmpatada: ['si la promoción termina empatada', { cancha: 'se desempata en la cancha', queda_el_de_arriba: 'se queda el de la división de arriba' }],
  cubreBaja: ['si se bajan más equipos de los que descienden, el lugar es', { perdedor_promocion: 'para el que perdió la promoción', siguiente_de_abajo: 'para el siguiente de la división de abajo', nadie: 'para nadie' }],
  bajaEnCurso: ['si un equipo se baja con el torneo empezado', { pierde_lo_que_falta: 'pierde los partidos que le faltan', anula_sus_partidos: 'no cuenta ninguno de sus partidos', segun_lo_jugado: 'depende de si jugó la mitad' }],
  entranNuevos: ['los equipos nuevos entran', { cada_torneo: 'antes de cada torneo', inicio_de_anio: 'sólo al empezar el año' }],
  divisionNuevos: ['los equipos nuevos van', { mas_baja: 'a la división más baja', organizacion: 'a la que elija la organización' }],
};
const oracion = (texto) => `${texto[0].toUpperCase()}${texto.slice(1)}.`;

/** Qué cambió, para avisarles a los equipos. Sólo nombra lo que es distinto. */
export function textoCambioDeReglas(antes, despues) {
  if (!antes) return oracion(`al terminar, ${resumenReglas(despues)}`);
  const partes = NUMEROS.some((c) => antes[c] !== despues[c])
    ? [oracion(`ahora ${resumenReglas(despues)}`), oracion(`antes: ${resumenReglas(antes)}`)] : [];
  for (const [campo, [pregunta, opciones]] of Object.entries(EN_PALABRAS)) {
    if (antes[campo] !== despues[campo]) partes.push(oracion(`${pregunta} ${opciones[despues[campo]]}`));
  }
  return partes.join(' ');
}

/** De la más alta a la más baja: A, B, C… */
export const ordenarDivisiones = (nombres) => [...new Set(nombres.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));

/** Que alcancen los equipos. `tamanos`: cuántos tiene cada división, de arriba hacia abajo. */
export function exigirQueEntren(reglas, tamanos) {
  tamanos.forEach((n, i) => {
    const salen = (i < tamanos.length - 1 ? reglas.descienden + reglas.promocion : 0) + (i ? reglas.ascienden + reglas.promocion : 0);
    const esLaUltima = i === tamanos.length - 1;
    if (esLaUltima ? i && salen > n : salen >= n && tamanos.length > 1) {
      throw new ReglasError(400, `Con ${n} equipos en una división no alcanzan para tantos ascensos, descensos y promociones.`, 'NO_ALCANZAN');
    }
  });
}

const clave = (c) => `${c.arriba}/${c.abajo}`;

/** Los movimientos de la tabla, antes de la promoción. `fuera`: los que ya se habían bajado. */
function segunLaTabla({ filas, divisiones, reglas, fuera }) {
  const quedan = divisiones.map((d) => filas.filter((f) => f.division === d && !fuera.has(f.equipo)).sort((a, b) => a.posicion - b.posicion));
  const destino = new Map(quedan.flatMap((lista, i) => lista.map((f) => [f.equipo, { i, motivo: 'Se mantiene' }])));
  const rol = new Map();
  const cruces = [];
  for (let i = 0; i < divisiones.length - 1; i += 1) {
    const [arriba, abajo] = [quedan[i], quedan[i + 1]];
    const bajas = filas.filter((f) => f.division === divisiones[i] && fuera.has(f.equipo)).length;
    // Cada baja ocupa un descenso directo.
    const descienden = Math.max(0, reglas.descienden - bajas);
    const desdeAbajo = [...arriba].reverse();
    for (const f of desdeAbajo.slice(0, descienden)) {
      destino.set(f.equipo, { i: i + 1, motivo: `Desciende: ${f.posicion}.º de ${divisiones[i]}` });
      rol.set(f.equipo, 'desciende');
    }
    for (const f of abajo.slice(0, reglas.ascienden)) {
      destino.set(f.equipo, { i, motivo: `Asciende: ${f.posicion}.º de ${divisiones[i + 1]}` });
      rol.set(f.equipo, 'asciende');
    }
    const deArriba = desdeAbajo.slice(descienden, descienden + reglas.promocion);
    const deAbajo = abajo.slice(reglas.ascienden, reglas.ascienden + reglas.promocion);
    deArriba.slice(0, deAbajo.length).forEach((f, n) => {
      cruces.push({ i, arriba: f.equipo, abajo: deAbajo[n].equipo });
      rol.set(f.equipo, `promo-${i}-${n}`);
      rol.set(deAbajo[n].equipo, `promo-${i}-${n}`);
    });
  }
  return { quedan, destino, rol, cruces };
}

/**
 * En qué zona de la tabla está cada equipo: 'asciende', 'promocion' o 'desciende'. Es la foto de hoy,
 * sin mirar cómo salió la promoción. `fuera`: los que se bajaron, que ocupan un descenso directo.
 * @returns {Map<string, 'asciende'|'promocion'|'desciende'>} los que no están en una zona no aparecen
 */
export function zonasDeTabla({ filas, reglas, fuera = new Set() }) {
  const { rol } = segunLaTabla({ filas, divisiones: ordenarDivisiones(filas.map((f) => f.division)), reglas, fuera });
  return new Map([...rol].map(([equipo, r]) => [equipo, r.startsWith('promo-') ? 'promocion' : r]));
}

/** El equipo que gana el cruce, o null si falta jugarlo o desempatarlo. */
function ganadorDe({ arriba, abajo, marcadorArriba, marcadorAbajo, jugado }, { promocionEmpatada }) {
  if (!jugado) return null;
  if (marcadorArriba === marcadorAbajo) return promocionEmpatada === 'queda_el_de_arriba' ? arriba : null;
  return marcadorArriba > marcadorAbajo ? arriba : abajo;
}

/**
 * @param {object} p
 * @param {{ equipo: string, division: string, posicion: number }[]} p.filas la tabla del torneo
 * @param {object} p.reglas ver REGLAS_POR_DEFECTO
 * @param {{ local: string, visitante: string, marcadorLocal: number, marcadorVisitante: number, jugado: boolean }[]} p.partidos los de promoción, en orden
 * @param {string[]} p.bajas equipos que no siguen
 * @param {(a: object, b: object) => boolean} p.empatados ¿iguales en todos los criterios?
 */
export function calcularMovimientos({ filas, reglas, partidos = [], bajas = [], empatados = () => false }) {
  const divisiones = ordenarDivisiones(filas.map((f) => f.division));
  const indice = new Map(filas.map((f) => [f.equipo, divisiones.indexOf(f.division)]));
  const seBajan = new Set(bajas.filter((e) => indice.has(e)));

  // Un cruce es entre dos divisiones vecinas; si se repitió, vale el último.
  const jugados = new Map();
  for (const p of partidos) {
    const [l, v] = [indice.get(p.local), indice.get(p.visitante)];
    if (l === undefined || v === undefined || Math.abs(l - v) !== 1) continue;
    const cruce = l < v
      ? { i: l, arriba: p.local, abajo: p.visitante, marcadorArriba: p.marcadorLocal, marcadorAbajo: p.marcadorVisitante, jugado: p.jugado }
      : { i: v, arriba: p.visitante, abajo: p.local, marcadorArriba: p.marcadorVisitante, marcadorAbajo: p.marcadorLocal, jugado: p.jugado };
    if (cruce.jugado) jugados.set(clave(cruce), cruce);
  }

  // Una baja anterior a la promoción ocupa un descenso y corre los cruces; una posterior no salva a
  // nadie. Se distinguen por quiénes la jugaron.
  const coincide = (t) => [...jugados.keys()].every((k) => t.cruces.some((c) => clave(c) === k));
  const conBajas = segunLaTabla({ filas, divisiones, reglas, fuera: seBajan });
  const sinBajas = segunLaTabla({ filas, divisiones, reglas, fuera: new Set() });
  const bajaTardia = seBajan.size > 0 && jugados.size > 0 && !coincide(conBajas) && coincide(sinBajas);
  const tabla = bajaTardia ? sinBajas : conBajas;
  const { destino, rol } = tabla;

  // Lo que se jugó manda sobre los cruces que salían de la tabla.
  const crucesDistintos = jugados.size > 0 && !coincide(tabla);
  const cruces = (crucesDistintos ? [...jugados.values()] : tabla.cruces.map((c) => ({ ...c, ...jugados.get(clave(c)) })))
    .map((c) => ({ ...c, ganador: ganadorDe(c, reglas) }));

  for (const { i, arriba, abajo, ganador } of cruces) {
    const perdedor = ganador === arriba ? abajo : arriba;
    if (ganador) {
      destino.set(ganador, { i, motivo: ganador === arriba ? 'Ganó la promoción y se mantiene' : 'Asciende: ganó la promoción' });
      destino.set(perdedor, { i: i + 1, motivo: perdedor === arriba ? 'Desciende: perdió la promoción' : 'Perdió la promoción y se mantiene' });
    } else {
      for (const e of [arriba, abajo]) destino.set(e, { i: null, motivo: 'A definir: falta la promoción' });
    }
  }
  for (const e of seBajan) destino.delete(e);

  // Cada división tiene que quedar del tamaño que marcan las reglas; lo que falte por bajas se cubre
  // desde la de abajo. El que descendió directo no se salva.
  const lugaresSinCubrir = [];
  const pendientesEn = (i) => cruces.filter((c) => !c.ganador && (c.i === i || c.i + 1 === i)).length;
  const cantidadEn = (i) => [...destino.values()].filter((d) => d.i === i).length + pendientesEn(i);
  for (let i = 0; i < divisiones.length - 1; i += 1) {
    const habia = filas.filter((f) => f.division === divisiones[i]).length;
    const objetivo = habia + reglas.ascienden - reglas.descienden + (i ? reglas.descienden - reglas.ascienden : 0);
    let faltan = seBajan.size ? objetivo - cantidadEn(i) : 0;
    if (faltan <= 0) continue;
    const esperando = cruces.some((c) => c.i === i && !c.ganador);
    if (reglas.cubreBaja !== 'nadie' && !esperando) {
      const perdieron = cruces.filter((c) => c.i === i).map((c) => (c.ganador === c.arriba ? c.abajo : c.arriba));
      const deAbajo = (tabla.quedan[i + 1] ?? []).map((f) => f.equipo);
      const candidatos = [...new Set([...(reglas.cubreBaja === 'perdedor_promocion' ? perdieron : []), ...deAbajo])];
      for (const e of candidatos) {
        if (!faltan) break;
        if (destino.get(e)?.i !== i + 1 || seBajan.has(e)) continue;
        destino.set(e, { i, motivo: indice.get(e) === i ? 'Se mantiene: cubre una baja' : 'Asciende: cubre una baja' });
        faltan -= 1;
      }
    }
    if (faltan) lugaresSinCubrir.push({ division: divisiones[i], lugares: faltan, esperaPromocion: esperando });
  }

  // Un empate total sólo importa si separa a dos equipos que tienen distinto destino.
  const empates = tabla.quedan.flatMap((lista, i) => lista.slice(1).flatMap((f, n) => {
    const previo = lista[n];
    return rol.get(previo.equipo) !== rol.get(f.equipo) && empatados(previo, f) ? [{ division: divisiones[i], equipos: [previo.equipo, f.equipo] }] : [];
  }));

  return {
    equipos: filas.map((f) => {
      if (seBajan.has(f.equipo)) return { equipo: f.equipo, de: f.division, a: null, cambio: 'baja', motivo: 'No sigue' };
      const { i, motivo } = destino.get(f.equipo);
      const antes = indice.get(f.equipo);
      const cambio = i === null ? 'a_definir' : i < antes ? 'asciende' : i > antes ? 'desciende' : null;
      return { equipo: f.equipo, de: f.division, a: i === null ? null : divisiones[i], cambio, motivo };
    }),
    promocion: cruces.map(({ i, arriba, abajo, ganador, jugado }) => ({
      divisiones: [divisiones[i], divisiones[i + 1]], arriba, abajo, ganador, falta: ganador ? null : jugado ? 'desempate' : 'jugar',
    })),
    divisiones: divisiones.map((nombre, i) => ({ nombre, habia: filas.filter((f) => f.division === nombre).length, quedan: cantidadEn(i) })),
    lugaresSinCubrir,
    empates,
    crucesDistintos,
  };
}
