// Ensayo de una liga completa, como la van a usar las organizaciones: cada persona entra con su
// cuenta y todo pasa por la API. Muestra qué anduvo y qué no.
//
//   node scripts/ensayo/liga.mjs             corre y borra todo
//   node scripts/ensayo/liga.mjs --dejar     deja el servidor prendido para mirar el resultado
import mongoose from 'mongoose';
import { levantar, PUERTO } from './servidor.mjs';
import { sumarExtras } from './extras.mjs';

const API = `http://127.0.0.1:${PUERTO}/api`;
const DIA = 86400000;
const servidor = await levantar();
const cuentas = {};
let fallas = 0;

const pedir = async (quien, metodo, ruta, body) => {
  const r = await fetch(API + ruta, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...(quien ? { authorization: `Bearer ${cuentas[quien].token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const texto = await r.text();
  let datos; try { datos = JSON.parse(texto); } catch { datos = texto; }
  return { status: r.status, datos };
};
/** Tiene que salir bien; si no, el ensayo no puede seguir. */
const hacer = async (quien, metodo, ruta, body) => {
  const r = await pedir(quien, metodo, ruta, body);
  if (r.status >= 300) throw new Error(`${quien ?? 'visitante'} ${metodo} ${ruta} → ${r.status} ${JSON.stringify(r.datos).slice(0, 400)}`);
  return r.datos;
};
const ver = (que, ok, detalle = '') => { if (!ok) fallas += 1; console.log(`${ok ? '  ok  ' : ' FALLA'} ${que}${ok || detalle === '' ? '' : ` → ${typeof detalle === 'string' ? detalle : JSON.stringify(detalle).slice(0, 500)}`}`); };
const paso = (n) => console.log(`\n${n}`);
const hasta = async (fn, ms = 6000) => { const fin = Date.now() + ms; let v; do { v = await fn(); if (v) return v; await new Promise((ok) => { setTimeout(ok, 100); }); } while (Date.now() < fin); return v; };
const lista = (d) => (Array.isArray(d) ? d : d?.items ?? d?.partidos ?? d?.data ?? []);
const avisos = async (quien, tipo) => lista(await hacer(quien, 'GET', '/notificaciones').then((d) => d.notificaciones ?? d)).filter((a) => a.tipo === tipo);

async function registrar(clave, nombre, confirmar = true) {
  const email = `${clave.toLowerCase()}@ensayo.test`;
  const { user, accessToken } = await hacer(null, 'POST', '/auth/registro', { email, nombre, password: 'Ensayo-1234' });
  cuentas[clave] = { uid: user.id, token: accessToken, email };
  if (confirmar) await confirmarEmail(clave);
}
async function confirmarEmail(clave) {
  // Sin proveedor de email, el link queda en el registro del servidor.
  const token = await hasta(() => servidor.salida().split(`Para: ${cuentas[clave].email}`)[1]?.match(/verificar-email\/([\w.-]+)/)?.[1]);
  await hacer(null, 'POST', '/auth/verificar-email', { token });
}

const EQUIPOS = ['Osos', 'Marvin', 'Halcones', 'Lobos', 'Pumas', 'Tigres'];
const E = {};
let org, federacion, sede, cat = {}, certamenId;

try {
  await mongoose.connect(servidor.uri, { dbName: 'test' });

  paso('1. Cuentas');
  await registrar('admin', 'Super Admin');
  await mongoose.connection.collection('usuarios').updateOne({ _id: cuentas.admin.uid }, { $set: { rol: 'admin' } });
  cuentas.admin.token = (await hacer(null, 'POST', '/auth/login', { email: cuentas.admin.email, password: 'Ensayo-1234' })).accessToken;
  await registrar('fede', 'Presidencia Federación');
  await registrar('nora', 'Nora Organiza', false);
  for (const e of EQUIPOS) await registrar(`dt${e}`, `DT ${e}`);
  for (const a of ['arbi', 'linea', 'plani']) await registrar(a, `Persona ${a}`);
  ver('12 cuentas registradas con su email', Object.keys(cuentas).length === 12);

  paso('2. La organización');
  federacion = (await hacer('admin', 'POST', '/organizaciones', { nombre: 'Federación de Ensayo' }))._id;
  await hacer('admin', 'POST', `/organizaciones/${federacion}/administradores`, { email: cuentas.fede.email });
  const sinEmail = await pedir('nora', 'POST', '/organizaciones', { nombre: 'Asociación de Ensayo' });
  ver('sin confirmar el email no puede crearla', sinEmail.status === 403, sinEmail);
  await confirmarEmail('nora');
  org = (await hacer('nora', 'POST', '/organizaciones', { nombre: 'Asociación de Ensayo' }))._id;
  ver('confirmado, queda lista como nueva', (await hacer(null, 'GET', `/organizaciones/${org}`)).nueva === true);

  const pedido = await hacer('nora', 'POST', '/afiliaciones', { lado: 'afiliado', organizacion: federacion, afiliada: org });
  const recibidas = (await hacer('fede', 'GET', `/afiliaciones/gestion?organizacion=${federacion}`)).recibidas;
  ver('a la federación le llega el pedido y le avisa que la avala', recibidas[0]?.avala === true, recibidas);
  await hacer('fede', 'POST', `/afiliaciones/${pedido._id}/respuesta`, { acepta: true });
  ver('aceptada, pasa a reconocida', (await hacer(null, 'GET', `/organizaciones/${org}`)).nueva === false);
  sede = (await hacer('nora', 'POST', '/sedes', { nombre: 'Polideportivo Ensayo', direccion: 'Calle 1', organizacion: org }));

  paso('3. Los equipos');
  for (const e of EQUIPOS) E[e] = (await hacer(`dt${e}`, 'POST', '/equipos', { nombre: e, tipo: 'club', pais: 'Argentina' }))._id;
  for (const e of EQUIPOS.slice(0, 5)) {
    const inv = await hacer('nora', 'POST', '/afiliaciones', { lado: 'organizacion', organizacion: org, equipo: E[e] });
    await hacer(`dt${e}`, 'POST', `/afiliaciones/${inv._id}/respuesta`, { acepta: true });
  }
  ver('5 equipos afiliados; Tigres queda afuera a propósito', (await hacer(null, 'GET', `/afiliaciones?organizacion=${org}`)).equipos.length === 5);

  paso('4. La liga: 2 categorías de una vez');
  const equipos = (nombres) => nombres.map((n) => ({ equipo: E[n] }));
  const alta = await hacer('nora', 'POST', '/certamenes/alta-guiada', {
    certamen: { organizacion: org, nombre: 'Liga de Ensayo', tipo: 'liga' },
    temporada: { nombre: '2027', fechaInicio: new Date(Date.now() + 7 * DIA).toISOString() },
    categorias: [
      { modalidad: 'Foam', categoria: 'Mixto', formato: 'liga_playoff', clasifican: 4, equipos: equipos(EQUIPOS), generarFixture: false },
      { modalidad: 'Cloth', categoria: 'Mixto', formato: 'liga', equipos: equipos(EQUIPOS.slice(0, 4)), generarFixture: true },
    ],
  });
  certamenId = alta.certamenId;
  [cat.foam, cat.cloth] = alta.categorias;
  ver('Foam: 5 adentro y 1 invitado', cat.foam.inscriptos === 5 && cat.foam.invitados === 1, cat.foam);
  ver('Cloth: 4 adentro y 6 partidos armados', cat.cloth.inscriptos === 4 && cat.cloth.partidos === 6, cat.cloth);
  const invitacion = await hasta(async () => lista((await hacer('dtTigres', 'GET', '/solicitudes-edicion?estado=pendiente&scope=aprobables')).solicitudes ?? []).find((s) => s.tipo === 'participacion-temporada-crear'));
  ver('Tigres ve la invitación', !!invitacion);
  ver('la organización no puede aceptarla por ellos', (await pedir('nora', 'PUT', `/solicitudes-edicion/${invitacion._id}`, { estado: 'aceptado' })).status === 403);
  await hacer('dtTigres', 'PUT', `/solicitudes-edicion/${invitacion._id}`, { estado: 'aceptado' });

  ver('la organización se entera de que Tigres aceptó', !!(await hasta(async () => (await avisos('nora', 'solicitud-resuelta')).find((a) => a.app === 'organizaciones' && a.titulo.startsWith('Tigres aceptó')))));

  paso('5. Un equipo se baja antes de empezar');
  const porEmpezar = lista(await hacer('dtPumas', 'GET', `/participacion-temporada/por-empezar?equipo=${E.Pumas}`));
  ver('Pumas ve que lo inscribieron', porEmpezar.length === 1, porEmpezar);
  const inscripciones = async (t) => lista(await hacer(null, 'GET', `/participacion-temporada?temporada=${t}`)).filter((p) => p.estado === 'activo');
  const dePumas = (await inscripciones(cat.foam.temporadaId)).find((p) => String(p.equipo?._id ?? p.equipo) === E.Pumas);
  await hacer('dtPumas', 'POST', `/participacion-temporada/${dePumas._id}/baja`, {});
  ver('quedan 5 equipos en Foam', (await inscripciones(cat.foam.temporadaId)).length === 5);
  ver('y a la organización le avisa', !!(await hasta(async () => (await avisos('nora', 'equipo-no-participa'))[0])));
  ver('ese aviso está entre los de su app', (await hacer('nora', 'GET', '/notificaciones?app=organizaciones')).items.some((a) => a.tipo === 'equipo-no-participa')
    && (await hacer('nora', 'GET', '/notificaciones?app=organizaciones')).items.every((a) => a.app === 'organizaciones'));

  paso('6. Fixture, fechas y árbitros');
  const fases = lista(await hacer(null, 'GET', `/fases?temporada=${cat.foam.temporadaId}`));
  const liga = fases.find((f) => f.tipo === 'liga'); const playoff = fases.find((f) => f.tipo === 'playoff');
  ver('la temporada tiene liga y playoffs', !!liga && !!playoff, fases.map((f) => [f.nombre, f.tipo]));
  await hacer('nora', 'POST', `/fases/${liga._id}/generar-fixture`, {});
  const partidosDe = async (fase) => lista(await hacer(null, 'GET', `/partidos?fase=${fase._id}&limit=100`));
  let deLiga = await partidosDe(liga);
  ver('todos contra todos entre 5: 10 partidos', deLiga.length === 10, deLiga.length);
  ver('y ninguno es de Pumas', !deLiga.some((p) => [p.equipoLocal, p.equipoVisitante].some((x) => String(x?._id ?? x) === E.Pumas)));
  const hoy = new Date(Date.now() - 2 * 3600000).toISOString();
  for (const p of deLiga) await hacer('nora', 'PUT', `/partidos/${p._id}`, { fecha: hoy, fechaConfirmada: true, sede: sede._id });
  const cuerpo = await hacer('nora', 'PUT', '/asignaciones-partido/cuerpo', {
    partidos: deLiga.map((p) => p._id),
    puestos: [{ rol: 'arbitro', usuarioId: cuentas.arbi.uid }, { rol: 'arbitro_linea', usuarioId: cuentas.linea.uid }, { rol: 'planillero', usuarioId: cuentas.plani.uid }],
  });
  ver('avisa que el árbitro tiene partidos a la misma hora', cuerpo.avisos.length > 0, cuerpo);
  ver('al árbitro le llega el aviso', !!(await hasta(async () => (await avisos('arbi', 'arbitraje-asignado'))[0])));

  paso('7. Se juega la liga');
  const nombre = (x) => EQUIPOS.find((e) => E[e] === String(x?._id ?? x));
  const fuerza = (x) => EQUIPOS.length - EQUIPOS.indexOf(nombre(x));
  const cargar = (quien, p, local, visitante) => pedir(quien, 'PUT', `/partidos/${p._id}`, { marcadorLocal: local, marcadorVisitante: visitante, marcadorModificadoManualmente: true, estado: 'finalizado' });
  const responder = (p, equipo, respuesta, extra = {}) => pedir(`dt${nombre(equipo)}`, 'POST', `/confirmaciones-resultado/${p._id}/respuesta`, { equipo: String(equipo._id ?? equipo), respuesta, ...visto.get(p._id), ...extra });
  const ajeno = await cargar('dtTigres', deLiga[0], 9, 0);
  ver('un DT no puede cargar el resultado', ajeno.status === 403, ajeno);
  ver('un juez de línea tampoco', (await cargar('linea', deLiga[0], 9, 0)).status === 403);
  const problemas = [];
  // Cada respuesta dice qué marcador se estaba mirando: si cambió en el medio, no vale.
  const visto = new Map();
  for (const [i, p] of deLiga.entries()) {
    const gana = fuerza(p.equipoLocal) > fuerza(p.equipoVisitante) ? [3, 1] : [1, 3];
    const [marcadorLocal, marcadorVisitante] = i === 0 ? gana.slice().reverse() : gana;
    visto.set(p._id, { marcadorLocal, marcadorVisitante });
    if (i === 1) ver('no deja cerrar la liga con partidos sin jugar', (await pedir('nora', 'POST', `/fases/${liga._id}/finalizar`, {})).status === 409);
    const r = await cargar(i % 2 ? 'plani' : 'arbi', p, marcadorLocal, marcadorVisitante);
    if (r.status >= 300) problemas.push([r.status, r.datos]);
  }
  ver('árbitro y planillero cargan los 10 resultados', problemas.length === 0, problemas);
  const [mal, ...resto] = deLiga;
  const correcto = fuerza(mal.equipoLocal) > fuerza(mal.equipoVisitante) ? [3, 1] : [1, 3];
  await hasta(async () => lista(await hacer(`dt${nombre(mal.equipoLocal)}`, 'GET', `/confirmaciones-resultado?equipo=${String(mal.equipoLocal._id ?? mal.equipoLocal)}`)).length === 4);
  const confirmados = [];
  for (const p of resto) for (const eq of [p.equipoLocal, p.equipoVisitante]) confirmados.push((await responder(p, eq, 'confirmado')).status);
  ver('los equipos confirman los otros 9', confirmados.every((s) => s === 200), confirmados);
  const reclamo = await responder(mal, mal.equipoLocal, 'reclamado', { motivo: 'Está al revés' });
  ver('uno reclama el que se cargó al revés', reclamo.status === 200, reclamo);
  ver('el reclamo le llega a la organización', lista(await hacer('nora', 'GET', `/confirmaciones-resultado/reclamos?organizacion=${org}`)).length === 1);
  const resuelto = await pedir('nora', 'POST', `/confirmaciones-resultado/${mal._id}/resolucion`, { accion: 'corregido', marcadorLocal: correcto[0], marcadorVisitante: correcto[1] });
  ver('la organización lo corrige', resuelto.status === 200, resuelto);

  ver('la temporada ya figura en curso', (await hacer(null, 'GET', `/certamenes/${certamenId}`)).ediciones[0].estado === 'en_curso');

  paso('8. Tabla y playoffs');
  const filas = (t) => lista(t?.tabla ?? t?.posiciones ?? t);
  const tabla = await hasta(async () => {
    const t = filas(await hacer(null, 'GET', `/fases/${liga._id}/tabla`));
    const n = t.map((f) => nombre(f.equipo ?? f.participacionTemporada?.equipo ?? f.equipoId) ?? f.equipo?.nombre ?? f.nombre);
    return n.join() === 'Osos,Marvin,Halcones,Lobos,Tigres' ? n : null;
  });
  ver('la tabla queda en el orden correcto', !!tabla, await hacer(null, 'GET', `/fases/${liga._id}/tabla`));
  const cierre = await hacer('nora', 'POST', `/fases/${liga._id}/finalizar`, {});
  const llave = await partidosDe(playoff);
  ver('al cerrar la liga, los cruces se arman solos', llave.length > 0 && cierre.detalles.cruces[0]?.estado === 'armados', cierre);
  const semis = llave.filter((p) => p.equipoLocal && p.equipoVisitante);
  ver('semifinales 1.º con 4.º y 2.º con 3.º', semis.map((p) => [nombre(p.equipoLocal), nombre(p.equipoVisitante)].sort().join('-')).sort().join() === 'Halcones-Marvin,Lobos-Osos', semis.map((p) => [nombre(p.equipoLocal), nombre(p.equipoVisitante)]));
  const jugar = async (p) => { const r = await cargar('nora', p, ...(fuerza(p.equipoLocal) > fuerza(p.equipoVisitante) ? [3, 0] : [0, 3])); if (r.status >= 300) throw new Error(JSON.stringify(r)); };
  for (const p of llave) await hacer('nora', 'PUT', `/partidos/${p._id}`, { fecha: hoy, fechaConfirmada: true });
  for (const p of semis) await jugar(p);
  const definidos = await hasta(async () => { const l = (await partidosDe(playoff)).filter((p) => !semis.some((s) => s._id === p._id) && p.equipoLocal && p.equipoVisitante); return l.length === llave.length - semis.length ? l : null; });
  ver('la final se completa sola', !!definidos?.some((p) => [nombre(p.equipoLocal), nombre(p.equipoVisitante)].sort().join() === 'Marvin,Osos'), definidos);
  for (const p of definidos ?? []) await jugar(p);

  paso('9. Cierre y lo que ve el público');
  const [ligaCloth] = lista(await hacer(null, 'GET', `/fases?temporada=${cat.cloth.temporadaId}`));
  for (const p of await partidosDe(ligaCloth)) await jugar(p);
  await new Promise((ok) => { setTimeout(ok, 1000); });
  await hacer('nora', 'POST', `/fases/${ligaCloth._id}/finalizar`, {});
  await hacer('nora', 'POST', `/fases/${playoff._id}/finalizar`, {});
  await hacer('nora', 'PUT', `/temporadas/${cat.foam.temporadaId}`, { estado: 'finalizada' });
  const publico = await hacer(null, 'GET', `/certamenes/${certamenId}`);
  const edicion = publico.ediciones[0];
  const foam = edicion.categorias.find((c) => c.modalidad === 'Foam');
  ver('una sola competencia con una edición y 2 categorías', publico.ediciones.length === 1 && edicion.categorias.length === 2, publico.ediciones);
  ver('con los dos campeones, la edición figura terminada', edicion.estado === 'finalizada', edicion.estado);
  ver('el campeón de Foam es Osos, por la final', foam.ganador?.nombre === 'Osos', foam);
  ver('el de Cloth también, por la tabla', edicion.categorias.find((c) => c.modalidad === 'Cloth').ganador?.nombre === 'Osos', edicion.categorias);
  const ficha = await hacer('arbi', 'POST', '/jugadores', { nombre: 'Persona arbi', genero: 'masculino' }).then((d) => d.jugador ?? d);
  const dirigidos = await hacer(null, 'GET', `/jugadores/${ficha._id}/arbitraje`);
  ver('el árbitro ve sus 10 partidos en su ficha', JSON.stringify(dirigidos).includes('10'), dirigidos);

  paso('10. Otra organización recibe la próxima edición');
  const sur = (await hacer('dtLobos', 'POST', '/organizaciones', { nombre: 'Club Lobos' }))._id;
  const af = await hacer('nora', 'POST', '/afiliaciones', { lado: 'organizacion', organizacion: org, afiliada: sur });
  await hacer('dtLobos', 'POST', `/afiliaciones/${af._id}/respuesta`, { acepta: true });
  const repetir = await hacer('nora', 'GET', `/certamenes/${certamenId}/alta-guiada`);
  ver('la próxima edición viene con los datos de la anterior', repetir.categorias.length === 2 && repetir.categorias.every((c) => c.anterior), repetir);
  const foamDe = repetir.categorias.find((c) => c.competencia.modalidad === 'Foam');
  const e28 = await hacer('nora', 'POST', '/certamenes/alta-guiada', {
    certamenId, temporada: { nombre: '2028', fechaInicio: new Date(Date.now() + 300 * DIA).toISOString() },
    categorias: [{ competenciaId: foamDe.competencia._id, copiarDe: foamDe.anterior._id, clasifican: 4, equipos: foamDe.anterior.equipos.map(({ equipo, zona }) => ({ equipo, zona })), generarFixture: true }],
  });
  const t28 = e28.categorias[0].temporadaId;
  ver('todos entran directo, sin volver a preguntar', e28.categorias[0].invitados === 0 && e28.categorias[0].inscriptos === foamDe.anterior.equipos.length, e28);
  const anf = await hacer('nora', 'POST', '/anfitrionas', { temporada: t28, organizacion: sur });
  await hacer('dtLobos', 'POST', `/anfitrionas/${anf._id}/respuesta`, { acepta: true });
  const [p28] = lista(await hacer(null, 'GET', `/partidos?temporadaId=${t28}&limit=5`));
  ver('la anfitriona pone la fecha en 2028', (await pedir('dtLobos', 'PUT', `/partidos/${p28._id}`, { fecha: new Date(Date.now() + 301 * DIA).toISOString() })).status === 200);
  if (process.argv.includes('--dejar')) {
    const de28 = lista(await hacer(null, 'GET', `/fases?temporada=${t28}`)).find((f) => f.tipo === 'liga');
    await sumarExtras({ hacer, registrar, cuentas, lista, equipos: E, liga: de28._id, sede: sede._id });
  }
  ver('pero no toca 2027', (await pedir('dtLobos', 'PUT', `/partidos/${deLiga[1]._id}`, { fecha: hoy })).status === 403);
} catch (error) {
  fallas += 1;
  console.log(` CORTE  ${error.message}`);
}
const errores = [...new Set(servidor.salida().split('\n').filter((l) => /error|unhandled/i.test(l) && !/errorHandler|"level":"info"/.test(l)))];
console.log(`\n${fallas ? `${fallas} problema(s)` : 'Todo el recorrido anduvo'}. Errores en el registro del servidor: ${errores.length}`);
errores.slice(0, 10).forEach((e) => console.log('   ', e.slice(0, 250)));
await mongoose.disconnect();
if (process.argv.includes('--dejar')) {
  console.log(`\nIDS organizacion=${org} certamen=${certamenId} foam=${cat.foam.competenciaId} cloth=${cat.cloth.competenciaId}\nQueda prendido en ${API}. Cuentas: <clave>@ensayo.test, contraseña Ensayo-1234 (nora, dtOsos, arbi…). Ctrl+C lo apaga.`);
  process.on('SIGINT', async () => { await servidor.apagar(); process.exit(0); });
} else {
  await servidor.apagar();
  process.exit(fallas ? 1 : 0);
}
