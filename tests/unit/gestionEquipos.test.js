import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

// El "token" de prueba es "uid" o "uid:admin". Permisos, transacciones y base son reales.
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
let app, mongo, hasTeamPermission, obtenerAdmins, liga, otra, libre, conDt, suelto;
const SUPER = 'super:admin';
const id = (d) => String(d._id);
const pedir = (metodo, ruta, user, body) => {
  const r = request(app)[metodo](ruta);
  if (user) r.set('Authorization', user);
  return body ? r.send(body) : r;
};
const hasta = async (fn) => {
  for (let i = 0; i < 50; i++) { const v = await fn(); if (v) return v; await new Promise((r) => { setTimeout(r, 40); }); }
  return fn();
};
const puede = (usuarioId, equipo, permission) => hasTeamPermission({ equipoId: id(equipo), usuarioId, permission });
const asignar = (org, equipos, user = SUPER) => pedir('post', '/gestion/asignar', user, { organizacion: id(org), equipos: equipos.map(id) });
const gestion = (user, a, activa, lado = 'afiliado') => pedir('put', `/afiliaciones/${id(a)}/gestion`, user, { activa, lado });
const afiliar = (org, equipo) => M.Afiliacion.create({
  organizacion: org._id, equipo: equipo._id, clave: 'x', estado: 'activa', iniciadaPor: 'afiliado', pedidaPor: 'dt', vence: new Date(),
});
const fichar = (user, jugador, equipo) => pedir('post', '/contratos', user, { jugadorId: id(jugador), equipoId: id(equipo) });

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  M.Org = await cargar('models/Organizacion.js');
  M.MiembroOrg = await cargar('models/Organizacion/MiembroOrganizacion.js');
  M.Afiliacion = await cargar('models/Organizacion/Afiliacion.js');
  M.Equipo = await cargar('models/Equipo/Equipo.js');
  M.Miembro = await cargar('models/Equipo/MiembroEquipo.js');
  M.Usuario = await cargar('models/Usuario.js');
  M.Jugador = await cargar('models/Jugador/Jugador.js');
  M.Contrato = await cargar('models/Jugador/JugadorEquipo.js');
  M.Entrenamiento = await cargar('models/Equipo/Entrenamiento.js');
  M.Aviso = await cargar('models/Notificacion.js');
  M.Invitacion = await cargar('models/InvitacionStaff.js');
  M.Solicitud = await cargar('models/SolicitudEdicion.js');
  ({ hasTeamPermission } = await import('../../src/services/teamPermissionService.js'));
  ({ obtenerAdminsParaSolicitud: obtenerAdmins } = await import('../../src/services/obtenerAdminsParaSolicitud.js'));
  app = express();
  app.use(express.json());
  app.use('/gestion', await cargar('routes/Organizaciones/gestionEquipos.js'));
  app.use('/afiliaciones', await cargar('routes/Organizaciones/afiliaciones.js'));
  app.use('/equipos', await cargar('routes/Equipos/equipos.js'));
  app.use('/contratos', await cargar('routes/Jugadores/jugadorEquipo.js'));
  app.use('/entrenamientos', await cargar('routes/Equipos/entrenamientos.js'));
  app.use('/invitaciones', await cargar('routes/invitacionesStaff.js'));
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
  await M.Usuario.create(['super', 'jefa', 'dt', 'nuevo', 'secre'].map((u) => ({
    _id: u, nombre: u, email: `${u}@x.com`, provider: 'local', ...(u === 'super' ? { rol: 'admin' } : {}),
  })));
  [liga, otra] = await M.Org.create([{ nombre: 'Liga', creadoPor: 'jefa' }, { nombre: 'Otra', creadoPor: 'otrajefa' }]);
  [libre, suelto, conDt] = await M.Equipo.create([
    { nombre: 'Libre', creadoPor: 'super', administradores: ['super'] },
    { nombre: 'Suelto', creadoPor: 'cuenta-borrada' },
    { nombre: 'Con DT', creadoPor: 'super', administradores: ['super', 'dt'] },
  ]);
});

describe('asignar equipos sin administrador', () => {
  it('sólo Overtime, y sólo los que no tienen admin propio', async () => {
    expect((await asignar(liga, [libre], 'jefa')).status).toBe(403);
    expect((await pedir('get', '/gestion/sin-admin', 'jefa')).status).toBe(403);
    expect((await pedir('get', '/gestion/sin-admin', SUPER)).body.map((e) => e.nombre)).toEqual(['Libre', 'Suelto']);

    const r = await asignar(liga, [libre, suelto, conDt]);
    expect(r.body.asignados.map((e) => e.nombre).sort()).toEqual(['Libre', 'Suelto']);
    expect(r.body.rechazados.map((e) => e.nombre)).toEqual(['Con DT']);
    expect((await pedir('get', '/gestion/sin-admin', SUPER)).body[0].gestion.nombre).toBe('Liga');
    expect(await hasta(() => M.Aviso.findOne({ usuario: 'jefa', app: 'organizaciones', link: '/equipos' }))).toBeTruthy();
  });

  it('no pisa a otra organización, ni con dos pedidos a la vez', async () => {
    const [a, b] = await Promise.all([asignar(liga, [libre]), asignar(otra, [libre])]);
    expect(a.body.asignados.length + b.body.asignados.length).toBe(1);
    expect(await M.Afiliacion.countDocuments({ equipo: libre._id, 'gestion.activa': true })).toBe(1);
  });

  it('usa la afiliación o el pedido que ya había', async () => {
    await afiliar(liga, libre);
    await M.Afiliacion.create({ organizacion: liga._id, equipo: suelto._id, clave: 'x', iniciadaPor: 'organizacion', pedidaPor: 'jefa', vence: new Date(Date.now() + 1e7) });
    expect((await asignar(liga, [libre, suelto])).body.asignados).toHaveLength(2);
    const filas = await M.Afiliacion.find().lean();
    expect(filas.map((f) => [f.estado, f.gestion.activa, f.gestion.origen])).toEqual([['activa', true, 'overtime'], ['activa', true, 'overtime']]);
  });
});

describe('qué puede la organización', () => {
  beforeEach(() => asignar(liga, [libre]));

  it('datos, plantel y entrenamientos; nada más', async () => {
    const si = ['team.settings.manage', 'members.manage', 'trainings.manage'];
    const no = ['team.*', 'stats.view_private', 'players.view_private', 'lineup.manage', 'matches.manage', 'stats.capture', 'stats.edit'];
    for (const p of si) expect([p, await puede('jefa', libre, p)]).toEqual([p, true]);
    for (const p of no) expect([p, await puede('jefa', libre, p)]).toEqual([p, false]);
    for (const p of si) expect([p, await puede('otrajefa', libre, p), await puede('jefa', suelto, p)]).toEqual([p, false, false]);
  });

  it('también quien tiene teams.manage en la organización, y no el resto de su gente', async () => {
    await M.MiembroOrg.create([
      { organizacion: liga._id, usuarioId: 'secre', rol: 'secretario', creadoPor: 'jefa' },
      { organizacion: liga._id, usuarioId: 'arbi', rol: 'arbitro', creadoPor: 'jefa' },
    ]);
    expect(await puede('secre', libre, 'members.manage')).toBe(true);
    expect(await puede('arbi', libre, 'members.manage')).toBe(false);
    expect((await pedir('get', `/gestion?organizacion=${id(liga)}`, 'arbi')).status).toBe(403);
  });

  it('edita los datos, pero no borra el equipo ni toca su staff ni sus admins', async () => {
    expect((await pedir('put', `/equipos/${id(libre)}`, 'jefa', { nombre: 'Libre FC', administradores: ['jefa'] })).status).toBe(200);
    expect((await M.Equipo.findById(libre._id)).administradores).toEqual(['super']);
    expect((await pedir('delete', `/equipos/${id(libre)}`, 'jefa')).status).toBe(403);
    expect((await pedir('get', `/equipos/${id(libre)}/miembros`, 'jefa')).status).toBe(403);
    expect((await pedir('post', `/equipos/${id(libre)}/administradores`, 'jefa', { adminUid: 'jefa' })).status).toBe(403);
  });

  it('ficha directo a quien no tiene dueño, termina contratos, y a los demás les tiene que pedir', async () => {
    const [sinDuenio, conDuenio] = await M.Jugador.create([
      { nombre: 'Ana', creadoPor: 'super' }, { nombre: 'Beto', creadoPor: 'beto', administradores: ['beto'] },
    ]);
    expect((await fichar('jefa', conDuenio, libre)).status).toBe(403);
    expect((await fichar('otrajefa', sinDuenio, libre)).status).toBe(403);
    const r = await fichar('jefa', sinDuenio, libre);
    expect(r.status).toBe(201);
    expect((await pedir('get', `/gestion?organizacion=${id(liga)}`, 'jefa')).body).toMatchObject([{ nombre: 'Libre', jugadores: 1, sinAdmin: true }]);
    expect((await pedir('get', `/contratos/opciones?equipo=${id(libre)}`, 'jefa')).body.map((j) => j.nombre)).toEqual(['Beto']);
    const fin = await pedir('put', `/contratos/${r.body._id}`, 'jefa', { hasta: '2020-01-01' });
    expect([fin.status, fin.body.estado]).toEqual([200, 'baja']);
  });

  it('un pedido de fichaje que le hacen al equipo le llega a la organización', async () => {
    const j = await M.Jugador.create({ nombre: 'Beto', creadoPor: 'beto', administradores: ['beto'] });
    const { grupos } = await obtenerAdmins('jugador-equipo-crear', null, { equipoId: id(libre), jugadorId: id(j) });
    expect(grupos.equipo).toEqual(expect.arrayContaining(['super', 'jefa']));
    const s = await pedir('post', '/solicitudes', 'beto', { tipo: 'jugador-equipo-crear', datosPropuestos: { equipoId: id(libre), jugadorId: id(j), rol: 'jugador', fechaInicio: '2026-01-01' } });
    expect(s.status).toBe(201);
    expect(await hasta(() => M.Aviso.findOne({ usuario: 'jefa', tipo: 'solicitud-pendiente', app: 'organizaciones' }))).toBeTruthy();
    expect((await pedir('put', `/solicitudes/${s.body._id}`, 'jefa', { estado: 'aceptado' })).status).toBe(200);
    expect(await M.Contrato.countDocuments({ equipo: libre._id, jugador: j._id, estado: 'aceptado' })).toBe(1);
  });

  it('lo que pide la organización lo acepta el jugador, no ella', async () => {
    const j = await M.Jugador.create({ nombre: 'Beto', creadoPor: 'beto', administradores: ['beto'] });
    const s = await pedir('post', '/solicitudes', 'jefa', { tipo: 'jugador-equipo-crear', datosPropuestos: { equipoId: id(libre), jugadorId: id(j), rol: 'jugador', fechaInicio: '2026-01-01' } });
    expect((await pedir('put', `/solicitudes/${s.body._id}`, 'jefa', { estado: 'aceptado' })).status).toBe(403);
    expect((await pedir('put', `/solicitudes/${s.body._id}`, 'beto', { estado: 'aceptado' })).status).toBe(200);
  });

  it('carga entrenamientos sin ver lo que anota el staff', async () => {
    const r = await pedir('post', '/entrenamientos', 'jefa', { equipo: id(libre), fecha: '2027-02-01T20:00:00Z' });
    expect(r.status).toBe(201);
    await M.Entrenamiento.updateOne({ _id: r.body._id }, { $set: { cierre: { bien: 'secreto', mal: '' } } });
    const lista = await pedir('get', `/entrenamientos?equipo=${id(libre)}`, 'jefa');
    expect(lista.status).toBe(200);
    expect(lista.body.entrenamientos[0].cierre).toBeUndefined();
    const edita = await pedir('put', `/entrenamientos/${r.body._id}`, 'jefa', { estado: 'cancelado' });
    expect([edita.status, edita.body.cierre]).toEqual([200, undefined]);
    expect((await pedir('get', `/entrenamientos/horarios?equipo=${id(libre)}`, 'jefa')).status).toBe(200);
    expect((await pedir('get', `/entrenamientos/grilla?equipo=${id(libre)}`, 'jefa')).status).toBe(403);
    expect((await pedir('get', `/entrenamientos?equipo=${id(libre)}`, 'otrajefa')).status).toBe(403);
  });
});

describe('cuando aparece el administrador', () => {
  const invitar = (user, equipo, datos = { admin: true }) => pedir('post', '/invitaciones', user, { tipo: 'equipo', entidad: id(equipo), ...datos });

  it('la organización lo invita, y al aceptar deja de administrar', async () => {
    await asignar(liga, [libre]);
    expect((await invitar('jefa', libre, { roles: ['entrenador'] })).status).toBe(403);
    const { body } = await invitar('jefa', libre);
    expect((await pedir('get', `/invitaciones/link/${body.token}`)).body.admin).toBe(true);
    expect((await pedir('post', `/invitaciones/link/${body.token}/aceptar`, 'nuevo', {})).status).toBe(200);
    expect(await puede('nuevo', libre, 'team.*')).toBe(true);
    expect(await puede('jefa', libre, 'members.manage')).toBe(false);
    const a = await M.Afiliacion.findOne({ equipo: libre._id }).lean();
    expect([a.estado, a.gestion.activa]).toEqual(['activa', false]);
    expect((await invitar('jefa', libre)).status).toBe(403);
    expect(await hasta(() => M.Aviso.findOne({ usuario: 'jefa', titulo: /ya tiene quien lo administre/ }))).toBeTruthy();

    // Si quiere ayuda, lo vuelve a prender: ahora es una decisión del equipo.
    expect((await gestion('nuevo', a, true)).status).toBe(200);
    expect(await puede('jefa', libre, 'members.manage')).toBe(true);
    expect((await M.Afiliacion.findById(a._id)).gestion.origen).toBe('equipo');
  });

  it('sumar un director técnico no le saca el equipo: no es el administrador', async () => {
    await asignar(liga, [libre]);
    const { body } = await invitar(SUPER, libre, { roles: ['entrenador'] });
    expect((await pedir('post', `/invitaciones/link/${body.token}/aceptar`, 'nuevo', {})).status).toBe(200);
    expect(await puede('nuevo', libre, 'lineup.manage')).toBe(true);
    expect(await puede('nuevo', libre, 'team.*')).toBe(false);
    expect(await puede('jefa', libre, 'members.manage')).toBe(true);
  });

  it('también por el alta directa y por el reclamo aprobado', async () => {
    await asignar(liga, [libre, suelto]);
    await pedir('post', `/equipos/${id(libre)}/administradores`, SUPER, { adminUid: 'nuevo' });
    expect(await puede('jefa', libre, 'members.manage')).toBe(false);
    const s = await pedir('post', '/solicitudes', 'nuevo', { tipo: 'usuario-solicitar-admin-equipo', entidad: id(suelto), datosPropuestos: { equipoId: id(suelto) } });
    expect((await pedir('put', `/solicitudes/${s.body._id}`, SUPER, { estado: 'aceptado' })).status).toBe(200);
    expect(await puede('jefa', suelto, 'members.manage')).toBe(false);
  });
});

describe('un equipo con DT', () => {
  it('lo prende y lo apaga el DT; la organización sólo lo puede soltar', async () => {
    const a = await afiliar(liga, conDt);
    expect((await gestion('jefa', a, true, 'organizacion')).status).toBe(403);
    expect((await gestion('jefa', a, true, 'afiliado')).status).toBe(403);
    expect((await gestion('dt', a, true)).status).toBe(200);
    expect(await puede('jefa', conDt, 'trainings.manage')).toBe(true);
    expect((await pedir('get', `/afiliaciones/gestion?equipo=${id(conDt)}`, 'dt')).body.activas[0].gestiona).toBe(true);
    // No le puede meter un admin a un equipo que ya tiene dueño.
    expect((await pedir('post', '/invitaciones', 'jefa', { tipo: 'equipo', entidad: id(conDt), admin: true })).status).toBe(403);
    // Sumar otro admin no le saca el permiso que eligió dar.
    await pedir('post', `/equipos/${id(conDt)}/administradores`, 'dt', { adminUid: 'nuevo' });
    expect(await puede('jefa', conDt, 'trainings.manage')).toBe(true);
    expect((await gestion('jefa', a, false, 'organizacion')).status).toBe(200);
    expect(await puede('jefa', conDt, 'trainings.manage')).toBe(false);
  });

  it('una sola organización a la vez, y cortar la afiliación la saca', async () => {
    const [a, b] = [await afiliar(liga, conDt), await afiliar(otra, conDt)];
    await gestion('dt', a, true);
    expect((await gestion('dt', b, true)).status).toBe(409);
    await pedir('post', `/afiliaciones/${id(a)}/fin`, 'dt', { lado: 'afiliado' });
    expect(await puede('jefa', conDt, 'members.manage')).toBe(false);
    expect((await gestion('dt', b, true)).status).toBe(200);
  });
});
