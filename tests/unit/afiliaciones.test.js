import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, res, next) => {
    const [uid, rol] = (req.headers.authorization ?? '').split(':');
    if (!uid) return res.status(401).json({});
    req.user = { uid, rol: rol || 'lector' };
    return next();
  },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const M = {};
let app, mongo, asociacion, club, federacion, equipos, liga;

const pedir = (metodo, ruta, body, user) => {
  const r = request(app)[metodo](ruta);
  if (user) r.set('Authorization', user);
  return body ? r.send(body) : r;
};
const hasta = async (fn) => {
  for (let i = 0; i < 50; i++) { const v = await fn(); if (v) return v; await new Promise((r) => { setTimeout(r, 40); }); }
  return fn();
};
const id = (d) => String(d._id);
const solicitar = (user, organizacion, quien, lado) => pedir('post', '/afiliaciones', { organizacion: id(organizacion), ...quien, lado }, user);
const responder = (user, a, acepta = true) => pedir('post', `/afiliaciones/${a._id}/respuesta`, { acepta }, user);
const cortar = (user, a, lado) => pedir('post', `/afiliaciones/${a._id}/fin`, { lado }, user);
/** Afiliación de un equipo a la asociación, ya aceptada. */
const afiliar = async (i, org = asociacion, jefe = 'jefa') => {
  const { body } = await solicitar(`dt${i}`, org, { equipo: id(equipos[i]) }, 'afiliado');
  expect((await responder(jefe, body)).status).toBe(200);
  return body;
};
const manana = () => new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
const alta = (nombre, lista, extra = {}) => pedir('post', '/competencias/alta-guiada', {
  competenciaId: id(liga), formato: 'liga', clasifican: 0, temporada: { nombre, fechaInicio: manana() },
  equipos: lista.map((i) => ({ equipo: id(equipos[i]) })), ...extra,
}, 'jefa');

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  M.Org = await cargar('models/Organizacion.js');
  M.MiembroOrg = await cargar('models/Organizacion/MiembroOrganizacion.js');
  M.Afiliacion = await cargar('models/Organizacion/Afiliacion.js');
  M.Competencia = await cargar('models/Competencia/Competencia.js');
  M.Temporada = await cargar('models/Competencia/Temporada.js');
  M.Fase = await cargar('models/Competencia/Fase.js');
  M.Equipo = await cargar('models/Equipo/Equipo.js');
  M.PT = await cargar('models/Equipo/ParticipacionTemporada.js');
  M.PF = await cargar('models/Equipo/ParticipacionFase.js');
  M.EC = await cargar('models/Equipo/EquipoCompetencia.js');
  M.Partido = await cargar('models/Partido/Partido.js');
  M.EP = await cargar('models/Equipo/EquipoPartido.js');
  M.Solicitud = await cargar('models/SolicitudEdicion.js');
  M.Aviso = await cargar('models/Notificacion.js');
  M.Actividad = await cargar('models/Actividad/Actividad.js');
  M.Recurrente = await cargar('models/Actividad/ActividadRecurrente.js');
  M.Sede = await cargar('models/Sede/Sede.js');
  app = express();
  app.use(express.json());
  app.use('/afiliaciones', await cargar('routes/Organizaciones/afiliaciones.js'));
  app.use('/competencias', await cargar('routes/Competencias/competencias.js'));
  app.use('/inscripciones', await cargar('routes/Equipos/participacionTemporada.js'));
  app.use('/solicitudes', await cargar('routes/solicitudEdicion.js'));
  await Promise.all(Object.values(M).map((m) => m.createCollection()));
  await Promise.all(Object.values(M).map((m) => m.syncIndexes()));
  jest.spyOn(console, 'log').mockImplementation(() => {});
}, 120000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  [asociacion, club, federacion] = await M.Org.create([
    { nombre: 'Asociación', creadoPor: 'jefa', administradores: ['jefa'] },
    { nombre: 'Club', creadoPor: 'clubista' },
    { nombre: 'Federación', creadoPor: 'fede' },
  ]);
  equipos = await M.Equipo.create(Array.from({ length: 5 }, (_, i) => ({ nombre: `Equipo ${i}`, creadoPor: `dt${i}` })));
  liga = await M.Competencia.create({
    nombre: 'Liga', organizacion: asociacion._id, modalidad: 'Foam', categoria: 'Mixto', tipo: 'liga',
    fechaInicio: new Date('2024-01-01'), creadoPor: 'jefa', administradores: ['jefa'],
  });
});

describe('afiliarse', () => {
  it('sin aceptación no hay afiliación, y sólo responde el otro lado', async () => {
    const r = await solicitar('dt0', asociacion, { equipo: id(equipos[0]) }, 'afiliado');
    expect([r.status, r.body.estado]).toEqual([201, 'pendiente']);
    expect((await pedir('get', `/afiliaciones?equipo=${id(equipos[0])}`)).body.afiliadoA).toEqual([]);
    const aviso = await hasta(() => M.Aviso.findOne({ usuario: 'jefa' }).lean());
    expect(aviso).toMatchObject({ tipo: 'afiliacion-pedida', app: 'organizaciones', link: '/dashboard' });

    expect((await responder('dt0', r.body)).status).toBe(403);
    expect((await responder('ajeno', r.body)).status).toBe(403);
    expect((await responder('jefa', r.body)).body.estado).toBe('activa');
    expect((await responder('jefa', r.body)).status).toBe(409);
    expect((await pedir('get', `/afiliaciones?equipo=${id(equipos[0])}`)).body.afiliadoA.map((o) => o.nombre)).toEqual(['Asociación']);
    expect(await hasta(() => M.Aviso.findOne({ usuario: 'dt0', tipo: 'afiliacion-resuelta', app: 'dt' }))).toBeTruthy();
  });

  it('nadie pide en nombre de otro ni con datos raros', async () => {
    const equipo = id(equipos[0]);
    expect((await solicitar('dt1', asociacion, { equipo }, 'afiliado')).status).toBe(403);
    expect((await solicitar('dt0', asociacion, { equipo }, 'organizacion')).status).toBe(403);
    expect((await solicitar(null, asociacion, { equipo }, 'afiliado')).status).toBe(401);
    expect((await solicitar('dt0', asociacion, { equipo, afiliada: id(club) }, 'afiliado')).status).toBe(400);
    expect((await pedir('post', '/afiliaciones', { organizacion: { $ne: null }, equipo, lado: 'afiliado' }, 'dt0')).status).toBe(400);
    expect(await M.Afiliacion.countDocuments()).toBe(0);
  });

  it('si los dos lo piden, el segundo pedido acepta; repetir el propio da 409', async () => {
    const quien = { equipo: id(equipos[0]) };
    await solicitar('dt0', asociacion, quien, 'afiliado');
    expect((await solicitar('dt0', asociacion, quien, 'afiliado')).status).toBe(409);
    expect((await solicitar('jefa', asociacion, quien, 'organizacion')).body.estado).toBe('activa');
    expect((await solicitar('jefa', asociacion, quien, 'organizacion')).status).toBe(409);
  });

  it('dos pedidos o dos aceptaciones a la vez dejan una sola', async () => {
    const quien = { equipo: id(equipos[0]) };
    const rs = await Promise.all([1, 2, 3].map(() => solicitar('dt0', asociacion, quien, 'afiliado')));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    const a = await M.Afiliacion.findOne().lean();
    const acepta = await Promise.all([1, 2].map(() => responder('jefa', a)));
    expect(acepta.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await M.Afiliacion.countDocuments()).toBe(1);
  });

  it('quien administra los dos lados no se pide permiso; el admin global sí pasa por la otra parte', async () => {
    const propio = await M.Equipo.create({ nombre: 'De la casa', creadoPor: 'jefa' });
    expect((await solicitar('jefa', asociacion, { equipo: id(propio) }, 'organizacion')).body.estado).toBe('activa');
    expect((await solicitar('root:admin', asociacion, { equipo: id(equipos[0]) }, 'organizacion')).body.estado).toBe('pendiente');
  });

  it('un pedido vencido no se puede aceptar y se puede repetir', async () => {
    const quien = { equipo: id(equipos[0]) };
    const { body } = await solicitar('dt0', asociacion, quien, 'afiliado');
    await M.Afiliacion.updateOne({ _id: body._id }, { vence: new Date(Date.now() - 1000) });
    expect((await responder('jefa', body)).status).toBe(409);
    expect((await pedir('get', `/afiliaciones/gestion?organizacion=${id(asociacion)}`, null, 'jefa')).body.recibidas).toEqual([]);
    expect((await solicitar('dt0', asociacion, quien, 'afiliado')).status).toBe(201);
    expect((await M.Afiliacion.findById(body._id)).estado).toBe('vencida');
  });

  it('un círculo da 409, al pedir y al aceptar', async () => {
    const sube = (user, org, afiliada) => solicitar(user, org, { afiliada: id(afiliada) }, 'afiliado');
    expect((await sube('jefa', asociacion, asociacion)).status).toBe(400);
    const vuelta = await sube('fede', club, federacion);
    expect(vuelta.status).toBe(201);
    await responder('jefa', (await sube('clubista', asociacion, club)).body);
    await responder('fede', (await sube('jefa', federacion, asociacion)).body);
    expect((await responder('clubista', vuelta.body)).status).toBe(409);
    expect((await sube('fede', asociacion, federacion)).status).toBe(409);
  });
});

describe('lo que se ve', () => {
  it('la cadena se hereda con su origen y no expone cuentas', async () => {
    await afiliar(0, club, 'clubista');
    await afiliar(1);
    await responder('jefa', (await solicitar('clubista', asociacion, { afiliada: id(club) }, 'afiliado')).body);
    await responder('fede', (await solicitar('jefa', federacion, { afiliada: id(asociacion) }, 'afiliado')).body);
    const { body } = await pedir('get', `/afiliaciones?organizacion=${id(asociacion)}`);
    expect(body.afiliadoA.map((o) => o.nombre)).toEqual(['Federación']);
    expect(body.equipos.map((e) => [e.nombre, e.via])).toEqual([['Equipo 0', 'Club'], ['Equipo 1', null]]);
    const fede = (await pedir('get', `/afiliaciones?organizacion=${id(federacion)}`)).body;
    expect(fede.organizaciones.map((o) => [o.nombre, o.via])).toEqual([['Asociación', null], ['Club', 'Asociación']]);
    expect(JSON.stringify([body, fede])).not.toMatch(/jefa|clubista|dt0|creadoPor|administradores/);
  });

  it('los pedidos sólo los ve quien administra', async () => {
    await solicitar('dt0', asociacion, { equipo: id(equipos[0]) }, 'afiliado');
    const ruta = `/afiliaciones/gestion?organizacion=${id(asociacion)}`;
    expect((await pedir('get', ruta, null, 'ajeno')).status).toBe(403);
    expect((await pedir('get', ruta, null, 'jefa')).body.recibidas).toMatchObject([{ lado: 'organizacion', otro: { nombre: 'Equipo 0', tipo: 'equipo' } }]);
    const suyo = (await pedir('get', `/afiliaciones/gestion?equipo=${id(equipos[0])}`, null, 'dt0')).body;
    expect(suyo.enviadas).toMatchObject([{ lado: 'afiliado', otro: { nombre: 'Asociación', tipo: 'organizacion' } }]);
  });
});

describe('actividades y sedes de los afiliados', () => {
  const agenda = async (org) => (await pedir('get', `/afiliaciones/agenda?organizacion=${id(org)}`)).body;
  const nombres = (a) => [a.semanales, a.eventos].map((l) => l.map((x) => [x.nombre, x.de]));
  const ocultar = (user, a, lado, oculta) => pedir('put', `/afiliaciones/${a._id}/visibilidad`, { lado, oculta: { actividades: false, sedes: false, ...oculta } }, user);
  let delClub, delEquipo;

  beforeEach(async () => {
    const dia = 86400000;
    const recurrente = { tipo: 'recreativo', diaSemana: 'viernes', horaInicio: '20:00', horaFin: '22:00', creadoPor: 'clubista' };
    await M.Recurrente.create([
      { ...recurrente, nombre: 'Viernes del club', organizacion: club._id, descripcion: 'Traer agua' },
      { ...recurrente, nombre: 'Oculta', organizacion: club._id, visibilidadPublica: false },
      { ...recurrente, nombre: 'Pausada', organizacion: club._id, activa: false },
      { ...recurrente, nombre: 'Terminada', organizacion: club._id, hasta: '2020-01-01' },
      { ...recurrente, nombre: 'Entreno abierto', tipo: 'entrenamiento', organizacion: club._id, equipo: equipos[0]._id, abierto: true },
      { ...recurrente, nombre: 'Entreno sin equipo', tipo: 'entrenamiento', organizacion: club._id },
      { ...recurrente, nombre: 'Ajena', organizacion: federacion._id },
    ]);
    const evento = { tipo: 'evento', creadoPor: 'jefa', fechaInicio: new Date(Date.now() + dia), fechaFin: new Date(Date.now() + 2 * dia) };
    const semanal = await M.Recurrente.findOne({ nombre: 'Viernes del club' });
    await M.Actividad.create([
      { ...evento, nombre: 'Copa propia', organizacion: asociacion._id },
      { ...evento, nombre: 'Taller privado', organizacion: club._id, visibilidadPublica: false },
      { ...evento, nombre: 'Pasado', organizacion: club._id, fechaInicio: new Date(0), fechaFin: new Date(1) },
      { ...evento, nombre: 'Fecha del viernes', organizacion: club._id, origenRecurrente: semanal._id },
    ]);
    await M.Sede.create([
      { nombre: 'Cancha del club', organizacion: club._id, creadoPor: 'clubista' },
      { nombre: 'Cancha del equipo', equipo: equipos[0]._id, creadoPor: 'dt0' },
      { nombre: 'Sin dueño', creadoPor: 'x' },
    ]);
    delEquipo = await afiliar(0, club, 'clubista');
    delClub = (await solicitar('clubista', asociacion, { afiliada: id(club) }, 'afiliado')).body;
    await responder('jefa', delClub);
  });

  it('llega lo público de toda la cadena con su origen; los entrenamientos, nunca', async () => {
    const a = await agenda(asociacion);
    expect(nombres(a)).toEqual([[['Viernes del club', 'Club']], [['Copa propia', null]]]);
    expect(a.semanales[0].descripcion).toBe('Traer agua');
    expect(a.sedes.map((s) => s.de).sort()).toEqual(['Club', 'Equipo 0']);
    expect(JSON.stringify(a)).not.toMatch(/Entreno|creadoPor|administradores|jugadores|clubista/);
    // No sube: el club no muestra lo de la asociación.
    expect(nombres(await agenda(club))[1]).toEqual([]);
    expect((await pedir('get', `/afiliaciones/agenda?organizacion=${id(equipos[0])}`)).status).toBe(404);
  });

  it('si oculta cualquiera de los dos no aparece, y el otro no lo puede deshacer', async () => {
    expect((await ocultar('ajeno', delClub, 'afiliado', { actividades: true })).status).toBe(403);
    expect((await ocultar('jefa', delClub, 'afiliado', { actividades: true })).status).toBe(403);
    expect((await pedir('put', `/afiliaciones/${delClub._id}/visibilidad`, { lado: 'afiliado', oculta: { sedes: 'si' } }, 'clubista')).status).toBe(400);

    expect((await ocultar('clubista', delClub, 'afiliado', { actividades: true })).status).toBe(200);
    await ocultar('jefa', delClub, 'organizacion', {});
    let a = await agenda(asociacion);
    expect([a.semanales.length, a.sedes.length]).toEqual([0, 2]);
    const [item] = (await pedir('get', `/afiliaciones/gestion?organizacion=${id(asociacion)}`, null, 'jefa')).body.activas;
    expect(item).toMatchObject({ oculta: { actividades: false, sedes: false }, ocultaElOtro: { actividades: true, sedes: false } });

    // Las sedes ocultas en el medio de la cadena tampoco traen lo de más abajo.
    await ocultar('jefa', delClub, 'organizacion', { sedes: true });
    a = await agenda(asociacion);
    expect(a.sedes).toEqual([]);
    expect((await agenda(club)).sedes).toHaveLength(2);
  });

  it('al cortar deja de verse', async () => {
    await cortar('dt0', delEquipo, 'afiliado');
    expect((await agenda(asociacion)).sedes.map((s) => s.de)).toEqual(['Club']);
    expect((await ocultar('dt0', delEquipo, 'afiliado', { sedes: true })).status).toBe(409);
  });
});

describe('ligas', () => {
  it('el afiliado directo entra sin haber jugado; el heredado y el ajeno reciben invitación', async () => {
    await afiliar(0);
    await afiliar(1, club, 'clubista');
    await responder('jefa', (await solicitar('clubista', asociacion, { afiliada: id(club) }, 'afiliado')).body);
    const datos = (await pedir('get', `/competencias/${id(liga)}/alta-guiada`, null, 'jefa')).body;
    expect(datos.equipos.map((e) => e.nombre)).toEqual(['Equipo 0']);
    expect((await alta('2027', [0, 1, 2])).body).toMatchObject({ inscriptos: 1, invitados: 2 });

    const nueva = await alta('2027', [0, 2], {
      competenciaId: undefined, competencia: { organizacion: id(asociacion), nombre: 'Copa', modalidad: 'Foam', categoria: 'Mixto', tipo: 'liga' },
    });
    expect(nueva.body).toMatchObject({ inscriptos: 1, invitados: 1 });
  });

  it('al cortar termina lo que jugaba y para la próxima hace falta invitación', async () => {
    const a = await afiliar(0);
    await alta('2027', [0]);
    expect((await cortar('ajeno', a, 'afiliado')).status).toBe(403);
    expect((await cortar('jefa', a, 'afiliado')).status).toBe(403);
    expect((await cortar('dt0', a, 'afiliado')).body.estado).toBe('cortada');
    expect((await cortar('jefa', a, 'organizacion')).status).toBe(409);
    expect(await M.PT.countDocuments({ equipo: equipos[0]._id, estado: 'activo' })).toBe(1);
    expect(await hasta(() => M.Aviso.findOne({ usuario: 'jefa', tipo: 'afiliacion-cortada' }))).toBeTruthy();

    const r = await alta('2028', [0]);
    expect(r.body).toMatchObject({ inscriptos: 0, invitados: 1 });
    expect((await pedir('post', '/inscripciones', { equipo: id(equipos[0]), temporada: r.body.temporadaId }, 'jefa')).status).toBe(409);

    await afiliar(0);
    expect((await alta('2029', [0])).body).toMatchObject({ inscriptos: 1, invitados: 0 });
  });
});

describe('no participamos', () => {
  const inscribir = async () => {
    await afiliar(0); await afiliar(1); await afiliar(2);
    const { body } = await alta('2027', [0, 1, 2], { generarFixture: true });
    expect(body.partidos).toBe(3);
    return body.temporadaId;
  };
  const porEmpezar = (i, user = `dt${i}`) => pedir('get', `/inscripciones/por-empezar?equipo=${id(equipos[i])}`, null, user);

  it('se baja solo, se cancelan sus partidos y se le avisa a la organización', async () => {
    const temporadaId = await inscribir();
    const [item] = (await porEmpezar(0)).body;
    expect(item).toMatchObject({ temporada: '2027', competencia: { nombre: 'Liga' }, organizacion: 'Asociación' });
    expect((await porEmpezar(0, 'ajeno')).body).toEqual([]);
    expect((await pedir('post', `/inscripciones/${item._id}/baja`, {}, 'dt1')).status).toBe(403);

    expect((await pedir('post', `/inscripciones/${item._id}/baja`, {}, 'dt0')).body).toEqual({ partidosCancelados: 2 });
    expect((await pedir('post', `/inscripciones/${item._id}/baja`, {}, 'dt0')).status).toBe(409);
    expect(await M.Partido.countDocuments({ temporada: temporadaId, estado: 'programado' })).toBe(1);
    expect(await M.PF.countDocuments({ participacionTemporada: item._id })).toBe(0);
    const aviso = await hasta(() => M.Aviso.findOne({ usuario: 'jefa', tipo: 'equipo-no-participa' }).lean());
    expect(aviso).toMatchObject({ app: 'organizaciones', link: `/competencias/${id(liga)}` });
    expect(aviso.mensaje).toContain('2 partidos');
    expect((await porEmpezar(0)).body).toEqual([]);
  });

  it('si ya empezó da 409, por fecha, por estado o por haber jugado', async () => {
    const temporadaId = await inscribir();
    const [item] = (await porEmpezar(0)).body;
    const intentar = async () => (await pedir('post', `/inscripciones/${item._id}/baja`, {}, 'dt0')).status;
    const futuro = new Date(Date.now() + 86400000);
    await M.Temporada.updateOne({ _id: temporadaId }, { fechaInicio: new Date(Date.now() - 1000) });
    expect(await intentar()).toBe(409);
    await M.Temporada.updateOne({ _id: temporadaId }, { fechaInicio: futuro, estado: 'en_curso' });
    expect(await intentar()).toBe(409);
    await M.Temporada.updateOne({ _id: temporadaId }, { estado: 'en_creacion' });
    await M.Partido.updateOne({ equipoLocal: equipos[0]._id }, { estado: 'finalizado' });
    await M.Partido.updateOne({ equipoVisitante: equipos[0]._id }, { estado: 'finalizado' });
    expect(await intentar()).toBe(409);
    expect((await porEmpezar(0)).body).toEqual([]);
    expect((await M.PT.findById(item._id)).estado).toBe('activo');
  });

  it('quien se bajó vuelve si acepta una invitación, y no se reactiva solo', async () => {
    const temporadaId = await inscribir();
    const [item] = (await porEmpezar(0)).body;
    await pedir('post', `/inscripciones/${item._id}/baja`, {}, 'dt0');
    expect((await pedir('put', `/inscripciones/${item._id}`, { estado: 'activo' }, 'dt0')).status).toBe(403);
    expect((await pedir('get', `/inscripciones/opciones?temporada=${temporadaId}`, null, 'jefa')).body.map((e) => e.nombre)).toContain('Equipo 0');

    const fase = await M.Fase.findOne({ temporada: temporadaId });
    const s = await M.Solicitud.create({
      tipo: 'participacion-temporada-crear', creadoPor: 'jefa',
      datosPropuestos: { equipoId: id(equipos[0]), temporadaId: String(temporadaId), faseId: id(fase) },
    });
    const r = await pedir('put', `/solicitudes/${s._id}`, { estado: 'aceptado' }, 'dt0');
    expect(r.status).toBe(200);
    expect((await M.PT.findById(item._id)).estado).toBe('activo');
    expect(await M.PF.countDocuments({ participacionTemporada: item._id })).toBe(1);
  });
});

describe('sugerencias para invitar', () => {
  it('los equipos de sus ligas y las organizaciones a las que pertenecen, sin los que ya están', async () => {
    const t = await M.Temporada.create({ nombre: '2026', competencia: liga._id, fechaInicio: new Date(), creadoPor: 'jefa' });
    await M.PT.create([0, 1, 2, 3].map((i) => ({ equipo: equipos[i]._id, temporada: t._id, estado: 'activo', creadoPor: 'jefa' })));
    await afiliar(0, club, 'clubista');
    await afiliar(1, club, 'clubista');
    await afiliar(1, federacion, 'fede');
    await afiliar(2); // ya afiliado
    await solicitar('jefa', asociacion, { equipo: id(equipos[3]) }, 'organizacion'); // ya invitado
    const { body: arriba } = await solicitar('jefa', federacion, { afiliada: id(asociacion) }, 'afiliado');
    await responder('fede', arriba); // está por encima: sería un círculo

    const ver = (user) => pedir('get', `/afiliaciones/sugerencias?organizacion=${id(asociacion)}`, undefined, user);
    expect((await ver('dt0')).status).toBe(403);
    expect((await ver('jefa')).body.map((s) => [s.nombre, s.tipo, s.relacion])).toEqual([
      ['Club', 'organizacion', ['Equipo 0', 'Equipo 1']],
      ['Equipo 0', 'equipo', ['Club']],
      ['Equipo 1', 'equipo', ['Club', 'Federación']],
    ]);
  });
});
