import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { permisosParaEditar } from '../../src/utils/permisosEdicionPartido.js';

// El "token" de prueba es "uid" o "uid:admin". Permisos, transacciones y base son reales.
jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, res, next) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({});
    const [uid, rol] = token.split(':');
    req.user = { uid, rol: rol || 'lector' };
    return next();
  },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({
  cargarRolDesdeBD: (_req, _res, next) => next(),
}));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
let mongo; let app; let hasMatchPermission; let hasTeamPermission;
const M = {};
let org; let liga; let copa; let equipo; let partido; let partidoCopa; let fase;

const oid = () => new mongoose.Types.ObjectId();
const pedir = (metodo, ruta, user, body) => {
  let r = request(app)[metodo](ruta);
  if (user) r = r.set('Authorization', user);
  return body === undefined ? r : r.send(body);
};
const invitar = async (datos, user = 'jefa') => pedir('post', '/invitaciones', user, datos);
const aceptar = (token, user) => pedir('post', `/invitaciones/link/${token}/aceptar`, user, {});
const sumar = async (user, datos) => {
  const { body } = await invitar(datos);
  return aceptar(body.token, user);
};
const enOrg = (roles, extra = {}) => ({ tipo: 'organizacion', entidad: String(org), roles, ...extra });
const puede = (usuarioId, permission, partidoId = partido) => hasMatchPermission({ partidoId: String(partidoId), usuarioId, permission });

beforeAll(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  M.Usuario = await cargar('models/Usuario.js');
  M.Organizacion = await cargar('models/Organizacion.js');
  M.Competencia = await cargar('models/Competencia/Competencia.js');
  M.Fase = await cargar('models/Competencia/Fase.js');
  M.Partido = await cargar('models/Partido/Partido.js');
  M.Asignacion = await cargar('models/Partido/AsignacionPartido.js');
  M.Equipo = await cargar('models/Equipo/Equipo.js');
  M.MiembroEquipo = await cargar('models/Equipo/MiembroEquipo.js');
  M.MiembroOrg = await cargar('models/Organizacion/MiembroOrganizacion.js');
  M.Invitacion = await cargar('models/InvitacionStaff.js');
  ({ hasMatchPermission } = await import('../../src/services/matchPermissionService.js'));
  ({ hasTeamPermission } = await import('../../src/services/teamPermissionService.js'));
  app = express();
  app.use(express.json());
  app.use('/invitaciones', await cargar('routes/invitacionesStaff.js'));
  app.use('/organizaciones', await cargar('routes/Organizaciones/miembrosOrganizacion.js'));
  app.use('/organizaciones', await cargar('routes/organizaciones.js'));
  app.use('/competencias', await cargar('routes/Competencias/competencias.js'));
  app.use('/fases', await cargar('routes/Competencias/fases.js'));
  app.use('/equipos', await cargar('routes/Equipos/equipos.js'));
  app.use('/partidos', await cargar('routes/partidos.js'));
  app.use('/jugador-partido', await cargar('routes/Jugadores/jugadorPartido.js'));
  app.use('/asignaciones', await cargar('routes/Partido/asignacionesPartido.js'));
  await Promise.all(Object.values(mongoose.models).map((m) => m.createCollection().catch(() => {})));
}, 120000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
  await M.Usuario.collection.insertMany(['jefa', 'jefa2', 'ana', 'beto', 'caro'].map((_id) => ({ _id, nombre: _id, email: `${_id}@x.com`, rol: 'lector' })));
  [org, liga, copa, equipo, partido, partidoCopa, fase] = Array.from({ length: 7 }, oid);
  await M.Organizacion.collection.insertOne({ _id: org, nombre: 'ADA', creadoPor: 'jefa', administradores: ['jefa', 'jefa2'] });
  await M.Competencia.collection.insertMany([
    { _id: liga, nombre: 'Liga', organizacion: org, creadoPor: 'jefa', administradores: ['jefa'], modalidad: 'Foam', categoria: 'Mixto' },
    { _id: copa, nombre: 'Copa', organizacion: org, creadoPor: 'jefa', administradores: ['jefa'], modalidad: 'Foam', categoria: 'Mixto' },
  ]);
  await M.Fase.collection.insertOne({ _id: fase, nombre: 'Grupos', competencia: liga, creadoPor: 'jefa', administradores: [] });
  await M.Equipo.collection.insertOne({ _id: equipo, nombre: 'Lobos', creadoPor: 'jefa', administradores: ['jefa'] });
  await M.Partido.collection.insertMany([
    { _id: partido, competencia: liga, fase, estado: 'programado', fecha: new Date(), modalidad: 'Foam', categoria: 'Mixto', creadoPor: 'jefa' },
    { _id: partidoCopa, competencia: copa, estado: 'programado', fecha: new Date(), modalidad: 'Foam', categoria: 'Mixto', creadoPor: 'jefa' },
  ]);
});

describe('invitación por link', () => {
  it('sólo el admin la crea, la ve y la anula', async () => {
    expect((await invitar(enOrg(['planillero']), 'ana')).status).toBe(403);
    expect((await invitar({ tipo: 'equipo', entidad: String(equipo), roles: ['entrenador'] }, 'ana')).status).toBe(403);
    const { body } = await invitar(enOrg(['planillero']));
    const lista = `/invitaciones?tipo=organizacion&entidad=${org}`;
    expect((await pedir('get', lista, 'ana')).status).toBe(403);
    expect((await pedir('get', lista, 'jefa')).body).toHaveLength(1);
    expect((await pedir('delete', `/invitaciones/${body._id}`, 'ana')).status).toBe(403);
    expect((await pedir('delete', `/invitaciones/${body._id}`, 'jefa')).status).toBe(200);
    expect((await aceptar(body.token, 'ana')).status).toBe(404);
  });
  it('se ve sin sesión, se acepta una sola vez y no expone el token guardado', async () => {
    const { body } = await invitar(enOrg(['planillero', 'arbitro']));
    const vista = await pedir('get', `/invitaciones/link/${body.token}`);
    expect(vista.body).toMatchObject({ tipo: 'organizacion', entidad: { nombre: 'ADA' }, roles: ['planillero', 'arbitro'] });
    const r = await Promise.all([aceptar(body.token, 'ana'), aceptar(body.token, 'beto')]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 410]);
    expect(await M.MiembroOrg.countDocuments()).toBe(1);
    expect(JSON.stringify(await M.Invitacion.find().lean())).not.toContain(body.token);
  });
  it('una segunda invitación suma roles, no los pisa', async () => {
    await sumar('ana', enOrg(['planillero']));
    await sumar('ana', enOrg(['video_analista']));
    expect((await M.MiembroOrg.findOne({ usuarioId: 'ana' })).roles).toEqual(['planillero', 'video_analista']);
  });
  it('vence, y deja de servir si quien la mandó ya no administra', async () => {
    const a = (await invitar(enOrg(['arbitro']), 'jefa2')).body.token;
    await M.Organizacion.updateOne({ _id: org }, { $pull: { administradores: 'jefa2' } });
    expect((await aceptar(a, 'ana')).status).toBe(410);
    const b = (await invitar(enOrg(['arbitro']))).body.token;
    await M.Invitacion.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await aceptar(b, 'ana')).status).toBe(410);
  });
  it('quien ya administra no gasta su propio link', async () => {
    const { token } = (await invitar(enOrg(['arbitro']))).body;
    expect((await aceptar(token, 'jefa')).status).toBe(409);
    expect((await aceptar(token, 'ana')).status).toBe(200);
  });
  it('puede sumar a otro admin', async () => {
    await sumar('ana', { tipo: 'equipo', entidad: String(equipo), admin: true });
    expect((await M.Equipo.findById(equipo)).administradores).toContain('ana');
    expect((await invitar({ tipo: 'equipo', entidad: String(equipo), roles: ['preparador_fisico'] }, 'ana')).status).toBe(201);
  });
  it('rechaza roles que no se ofrecen y competencias ajenas', async () => {
    expect((await invitar(enOrg(['presidente']))).status).toBe(400);
    expect((await invitar(enOrg([]))).status).toBe(400);
    expect((await invitar(enOrg(['organizador']))).status).toBe(400);
    expect((await invitar(enOrg(['organizador'], { competencias: [String(oid())] }))).status).toBe(400);
    expect((await invitar({ tipo: 'constructor', entidad: String(org), roles: ['arbitro'] })).status).toBe(400);
  });
});

describe('organizador', () => {
  beforeEach(() => sumar('ana', enOrg(['organizador'], { competencias: [String(liga)] })));

  it('ve su organización y gestiona sólo lo asignado', async () => {
    expect((await pedir('get', '/organizaciones/admin', 'ana')).body).toEqual([expect.objectContaining({ nombre: 'ADA', esAdmin: false, misRoles: ['organizador'] })]);
    expect((await pedir('get', `/organizaciones/${org}/mis-permisos`, 'ana')).body).toMatchObject({ esAdmin: false, canManageMembers: false, canManageEvents: false, competencias: [String(liga)] });
    expect((await pedir('put', `/competencias/${liga}`, 'ana', { descripcion: 'x' })).status).toBe(200);
    expect((await pedir('put', `/competencias/${copa}`, 'ana', { descripcion: 'x' })).status).toBe(403);
    expect((await pedir('put', `/fases/${fase}`, 'ana', { nombre: 'Zona' })).status).toBe(200);
    expect(await puede('ana', 'match.resultado')).toBe(true);
    expect(await puede('ana', 'match.resultado', partidoCopa)).toBe(false);
  });
  it('no suma gente, ni cambia de manos la competencia, ni la borra', async () => {
    expect((await pedir('post', `/organizaciones/${org}/miembros`, 'ana', { usuarioId: 'beto', roles: ['planillero'] })).status).toBe(403);
    expect((await pedir('post', `/competencias/${liga}/administradores`, 'ana', { adminUid: 'beto' })).status).toBe(403);
    await pedir('put', `/competencias/${liga}`, 'ana', { administradores: ['ana', 'beto'], organizacion: String(oid()) });
    expect(await M.Competencia.findById(liga).lean()).toMatchObject({ organizacion: org, administradores: ['jefa', 'ana'] });
    expect((await pedir('delete', `/competencias/${liga}`, 'ana')).status).toBe(403);
    expect((await pedir('delete', `/organizaciones/${org}`, 'ana')).status).toBe(403);
  });
  it('reparte partidos sólo entre el staff cargado', async () => {
    const asignar = (usuarioId, user = 'ana') => pedir('post', '/asignaciones', user, { usuarioId, partido: String(partido), rol: 'planillero' });
    expect((await asignar('beto')).status).toBe(403);
    await sumar('beto', enOrg(['planillero']));
    expect((await asignar('beto')).status).toBe(201);
    expect((await asignar('caro', 'jefa')).status).toBe(201);
  });
  it('al cambiarle el rol o sacarlo pierde las competencias', async () => {
    const { body } = await pedir('get', `/organizaciones/${org}/miembros`, 'jefa');
    expect(body[0]).toMatchObject({ roles: ['organizador'], competencias: [{ nombre: 'Liga' }], usuarioId: { email: 'ana@x.com' } });
    const ruta = `/organizaciones/${org}/miembros/${body[0]._id}`;
    const cambio = await pedir('put', ruta, 'jefa', { roles: ['organizador', 'arbitro'], competencias: [String(copa)] });
    expect(cambio.body).toMatchObject({ roles: ['organizador', 'arbitro'], competencias: [{ nombre: 'Copa' }] });
    expect(await puede('ana', 'match.resultado')).toBe(false);
    await pedir('delete', ruta, 'jefa');
    expect(await puede('ana', 'match.resultado', partidoCopa)).toBe(false);
    expect((await pedir('get', '/organizaciones/admin', 'ana')).body).toEqual([]);
  });
});

describe('otros roles de la organización', () => {
  it('el videoanalista toca videos y estadísticas, nunca el resultado', async () => {
    await sumar('ana', enOrg(['video_analista']));
    expect(await puede('ana', 'match.video')).toBe(true);
    expect(await puede('ana', 'match.stats')).toBe(true);
    for (const p of ['match.resultado', 'match.sets', 'match.lineup', 'match.gestion']) expect(await puede('ana', p)).toBe(false);
  });
  it('planillero y árbitro cargados no pueden nada hasta que les asignan un partido', async () => {
    await sumar('ana', enOrg(['planillero', 'arbitro']));
    expect(await puede('ana', 'match.sets')).toBe(false);
    expect((await pedir('get', '/partidos/admin', 'ana')).body).toEqual([]);
  });
  it('los roles viejos siguen valiendo, salvo sumar gente', async () => {
    await M.MiembroOrg.collection.insertOne({ organizacion: org, usuarioId: 'ana', rol: 'secretario', permisos: ['members.manage'], estado: 'activo', creadoPor: 'jefa' });
    const { body } = await pedir('get', `/organizaciones/${org}/mis-permisos`, 'ana');
    expect(body).toMatchObject({ canManageEvents: true, canManageMembers: false });
    expect((await pedir('post', `/organizaciones/${org}/miembros`, 'ana', { usuarioId: 'beto', rol: 'staff' })).status).toBe(403);
  });
});

describe('partido', () => {
  const asignar = (usuarioId, rol, donde = { partido: String(partido) }) => pedir('post', '/asignaciones', 'jefa', { usuarioId, rol, ...donde });
  const mios = async (user) => (await pedir('get', '/partidos/admin', user)).body;

  it('cada persona ve sus partidos y lo que puede hacer en ellos', async () => {
    await asignar('ana', 'transmision');
    await asignar('beto', 'mesa', { fase: String(fase) });
    expect(await mios('ana')).toEqual([expect.objectContaining({ _id: String(partido), misRoles: ['transmision'], misPermisos: ['match.broadcast', 'match.video', 'match.view_private'] })]);
    expect((await mios('beto')).map((p) => p._id)).toEqual([String(partido)]);
    expect((await mios('jefa2')).map((p) => p.misPermisos)).toEqual([['match.*'], ['match.*']]);
    expect(await mios('caro')).toEqual([]);
    await M.Partido.updateOne({ _id: partido }, { $set: { estado: 'finalizado' } });
    expect(await mios('ana')).toEqual([]);
  });
  it('dos funciones a la vez, pero no la misma repetida', async () => {
    expect((await asignar('ana', 'transmision')).status).toBe(201);
    expect((await asignar('ana', 'mesa')).status).toBe(201);
    expect((await asignar('ana', 'mesa')).status).toBe(400);
    expect((await mios('ana'))[0].misRoles.sort()).toEqual(['mesa', 'transmision']);
  });
  it('cada rol tiene lo suyo', async () => {
    await asignar('ana', 'transmision');
    await asignar('beto', 'mesa');
    await asignar('caro', 'arbitro');
    expect([await puede('ana', 'match.broadcast'), await puede('ana', 'match.sets')]).toEqual([true, false]);
    expect([await puede('beto', 'match.sets'), await puede('beto', 'match.resultado'), await puede('beto', 'match.broadcast')]).toEqual([true, false, false]);
    expect([await puede('caro', 'match.resultado'), await puede('caro', 'match.broadcast')]).toEqual([true, false]);
  });
  it('la mesa guarda el marcador y el árbitro cierra el partido', async () => {
    const nuevo = await M.Partido.create({
      equipoLocal: new mongoose.Types.ObjectId(), equipoVisitante: new mongoose.Types.ObjectId(),
      fecha: new Date(), modalidad: 'Foam', categoria: 'Mixto', estado: 'en_juego', creadoPor: 'jefa',
    });
    for (const [usuarioId, rol] of [['caro', 'arbitro'], ['beto', 'mesa']]) {
      await M.Asignacion.create({ usuarioId, rol, partido: nuevo._id, creadoPor: 'jefa' });
    }
    const editar = (user, body) => pedir('put', `/partidos/${nuevo._id}`, user, body);
    expect((await editar('beto', { marcadorLocal: 2, marcadorVisitante: 1 })).status).toBe(200);
    const cierre = await editar('caro', { estado: 'finalizado', marcadorLocal: 2, marcadorVisitante: 1, marcadorModificadoManualmente: true });
    expect([cierre.status, cierre.body.estado]).toEqual([200, 'finalizado']);
  });
  it('organiza el lugar: sede existente, cancha de esa sede y texto con su nombre', async () => {
    const Sede = await cargar('models/Sede/Sede.js');
    await cargar('models/Partido/MatchTeam.js');
    const [moran, orione] = await Sede.create([
      { nombre: 'Morán', canchas: ['Cancha 1'], creadoPor: 'otro', administradores: ['otro'], coordenadas: { lat: -34.5, lng: -58.4 } },
      { nombre: 'Don Orione', creadoPor: 'otro' },
    ]);
    const editar = (body, user = 'jefa') => pedir('put', `/partidos/${partido}`, user, body);
    const r = await editar({ sede: String(moran._id), cancha: 'Cancha 1' });
    expect(r.body).toMatchObject({ sede: String(moran._id), cancha: 'Cancha 1', ubicacion: 'Morán' });
    expect((await editar({ cancha: 'Cancha 9' })).status).toBe(400);
    expect((await editar({ sede: 'cualquiera' })).status).toBe(400);
    expect((await editar({ sede: String(oid()) })).body.message).toBe('La sede elegida ya no existe');
    expect((await editar({ fecha: new Date() })).body).toMatchObject({ cancha: 'Cancha 1', ubicacion: 'Morán' });

    // En los listados y el detalle va la sede, sin quién la administra.
    const detalle = (await pedir('get', `/partidos/${partido}`)).body.sede;
    const listado = await pedir('get', `/partidos?sede=${moran._id}`);
    expect(listado.body.error).toBeUndefined();
    const enLista = listado.body.items[0].sede;
    for (const s of [detalle, enLista]) {
      expect(s).toMatchObject({ nombre: 'Morán', coordenadas: { lat: -34.5 } });
      expect([s.creadoPor, s.administradores]).toEqual([undefined, undefined]);
    }

    // Al cambiar de sede, la cancha de la anterior no se arrastra; al sacarla, vuelve a valer el texto.
    await Sede.updateOne({ _id: orione._id }, { canchas: ['A'] });
    expect((await editar({ sede: String(orione._id) })).body).toMatchObject({ cancha: null, ubicacion: 'Don Orione' });
    expect((await editar({ sede: null, cancha: null, ubicacion: 'Plaza' })).body).toMatchObject({ sede: null, ubicacion: 'Plaza' });

    await asignar('caro', 'arbitro');
    expect((await editar({ sede: String(moran._id) }, 'caro')).status).toBe(403);
  });
  it('quien carga el resultado no mueve la fecha ni la competencia', async () => {
    await asignar('caro', 'arbitro');
    await asignar('beto', 'mesa');
    const editar = (user, body) => pedir('put', `/partidos/${partido}`, user, body);
    expect((await editar('caro', { marcadorLocal: 2, fecha: new Date() })).status).toBe(403);
    expect((await editar('beto', { estado: 'finalizado' })).status).toBe(403);
    expect((await editar('beto', { fecha: new Date() })).status).toBe(403);
    expect(permisosParaEditar({ marcadorLocal: 1, estado: 'en_juego' })).toEqual(['match.sets', 'match.resultado']);
    expect(permisosParaEditar({ videoUrl: 'x' })).toEqual(['match.video']);
    expect(permisosParaEditar({})).toEqual(['match.resultado']);
  });
});

describe('equipo', () => {
  const enEquipo = (roles) => ({ tipo: 'equipo', entidad: String(equipo), roles });
  const tiene = (usuarioId, permission) => hasTeamPermission({ equipoId: String(equipo), usuarioId, permission });

  it('los permisos de varios roles se suman y se van con el rol', async () => {
    await sumar('ana', enEquipo(['preparador_fisico', 'video_analista']));
    expect([await tiene('ana', 'trainings.manage'), await tiene('ana', 'stats.edit'), await tiene('ana', 'team.*')]).toEqual([true, true, false]);
    const r = await pedir('put', `/equipos/${equipo}/miembros/ana`, 'jefa', { roles: ['preparador_fisico'] });
    expect(r.body.roles).toEqual(['preparador_fisico']);
    expect(await tiene('ana', 'stats.edit')).toBe(false);
  });
  it('el listado dice con qué rol entra cada uno', async () => {
    await sumar('ana', enEquipo(['entrenador']));
    expect((await pedir('get', '/equipos/admin', 'ana')).body[0]).toMatchObject({ esAdmin: false, misRoles: ['entrenador'] });
    expect((await pedir('get', '/equipos/admin', 'jefa')).body[0]).toMatchObject({ esAdmin: true, misPermisos: ['team.*'] });
    expect((await pedir('get', `/equipos/${equipo}/miembros`, 'ana')).status).toBe(403);
    expect((await pedir('get', `/equipos/${equipo}/miembros`, 'jefa')).body.miembros[0]).toMatchObject({ roles: ['entrenador'], usuario: { email: 'ana@x.com' } });
  });
  it('en un amistoso cada director técnico carga la formación de su equipo, no la del rival', async () => {
    const [rival, amistoso] = [oid(), oid()];
    await M.Equipo.collection.insertOne({ _id: rival, nombre: 'Osos', creadoPor: 'beto', administradores: ['beto'] });
    await M.Partido.collection.insertOne({ _id: amistoso, equipoLocal: rival, equipoVisitante: equipo, estado: 'programado', fecha: new Date(), creadoPor: 'beto' });
    await sumar('ana', enEquipo(['entrenador']));
    await sumar('caro', enEquipo(['video_analista']));
    const agregar = (user, eq, p = amistoso) => pedir('post', '/jugador-partido', user, { partido: String(p), equipo: String(eq), jugador: String(oid()) });
    const propio = await agregar('ana', equipo);
    expect(propio.status).toBe(201);
    expect([(await agregar('ana', rival)).status, (await agregar('caro', equipo)).status, (await agregar('ana', equipo, partido)).status]).toEqual([403, 403, 403]);
    const cambio = await pedir('put', `/jugador-partido/${propio.body._id}`, 'ana', { rol: 'entrenador', equipo: String(rival) });
    expect(cambio.body).toMatchObject({ rol: 'entrenador', equipo: String(equipo) });
    const delRival = await agregar('beto', rival);
    expect((await pedir('delete', `/jugador-partido/${delRival.body._id}`, 'ana')).status).toBe(403);
    expect((await pedir('get', `/partidos/${amistoso}/mis-permisos`, 'ana')).body).toMatchObject({ canManageLineup: false, equiposFormacion: [String(equipo)] });
  });
  it('una pantalla vieja que manda un solo rol sigue andando', async () => {
    const alta = await pedir('post', `/equipos/${equipo}/miembros`, 'jefa', { usuarioId: 'ana', rol: 'video_analista', permisos: ['stats.capture'] });
    expect(alta.body.roles).toEqual(['video_analista']);
    const cambio = await pedir('put', `/equipos/${equipo}/miembros/ana`, 'jefa', { rol: 'entrenador', permisos: [] });
    expect(cambio.body).toMatchObject({ rol: 'entrenador', roles: ['entrenador'] });
    expect(await tiene('ana', 'trainings.manage')).toBe(true);
  });
});
