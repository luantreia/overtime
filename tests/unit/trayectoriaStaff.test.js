import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, res, next) => {
    const uid = req.headers.authorization;
    if (!uid) return res.status(401).json({});
    req.user = { uid, rol: 'lector' };
    return next();
  },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const M = {};
let mongo; let app; let osos; let ficha; let unirEtapas;
const DIA = 86400000;
const hace = (dias) => new Date(Date.now() - dias * DIA);
const pedir = (metodo, ruta, quien, body) => {
  const r = request(app)[metodo](ruta);
  if (quien) r.set('Authorization', quien);
  return body ? r.send(body) : r;
};
const trayectoria = async (j = ficha) => (await pedir('get', `/jugadores/${j._id}/trayectoria-staff`)).body;

const ruta = (uid = '') => `/equipos/${osos._id}/miembros${uid && `/${uid}`}`;

beforeAll(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  const modelos = { Usuario: 'Usuario', Equipo: 'Equipo/Equipo', Miembro: 'Equipo/MiembroEquipo', Etapa: 'Equipo/EtapaStaff', Jugador: 'Jugador/Jugador', Contrato: 'Jugador/JugadorEquipo', Partido: 'Partido/Partido' };
  for (const [k, v] of Object.entries(modelos)) M[k] = await cargar(`models/${v}.js`);
  ({ unirEtapas } = await import('../../src/services/trayectoriaStaffService.js'));
  app = express();
  app.use(express.json());
  app.use('/equipos', await cargar('routes/Equipos/equipos.js'));
  app.use('/jugadores', await cargar('routes/Jugadores/jugadores.js'));
  app.use('/invitaciones', await cargar('routes/invitacionesStaff.js'));
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes().catch(() => {})));
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });
beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
  await M.Usuario.collection.insertMany(['jefa', 'ana'].map((_id) => ({ _id, nombre: _id, email: `${_id}@x.com`, rol: 'lector' })));
  osos = await M.Equipo.create({ nombre: 'Osos', creadoPor: 'jefa', administradores: ['jefa'] });
  ficha = await M.Jugador.create({ nombre: 'Ana', creadoPor: 'jefa', userId: 'ana' });
});

it('sumarse por link, cambiar de rol e irse deja la historia escrita', async () => {
  const { body } = await pedir('post', '/invitaciones', 'jefa', { tipo: 'equipo', entidad: String(osos._id), roles: ['entrenador', 'video_analista'] });
  expect((await pedir('post', `/invitaciones/link/${body.token}/aceptar`, 'ana', {})).status).toBe(200);
  expect((await trayectoria()).map((e) => [e.cargo, e.equipo.nombre, e.hasta])).toEqual(expect.arrayContaining([['Director técnico', 'Osos', null], ['Videoanalista', 'Osos', null]]));

  await M.Etapa.updateMany({}, { $set: { desde: hace(400) } });
  await pedir('put', ruta('ana'), 'jefa', { roles: ['video_analista', 'preparador_fisico'] });
  expect(await M.Etapa.countDocuments({ hasta: null })).toBe(2);
  expect((await M.Etapa.findOne({ rol: 'entrenador' })).hasta).toBeTruthy();

  expect((await pedir('delete', ruta('ana'), 'jefa')).status).toBe(200);
  // El de preparador físico duró segundos: fue un error de carga.
  const quedo = await trayectoria();
  expect(quedo.map((e) => e.rol).sort()).toEqual(['entrenador', 'video_analista']);
  expect(quedo.every((e) => e.hasta)).toBe(true);
});

it('quien ya estaba antes de llevar la historia cuenta desde que se lo sumó, y no la pierde al irse', async () => {
  await M.Miembro.collection.insertOne({ equipo: osos._id, usuarioId: 'ana', rol: 'entrenador', estado: 'activo', creadoPor: 'jefa', createdAt: hace(200), updatedAt: hace(200) });
  expect(await trayectoria()).toMatchObject([{ cargo: 'Director técnico', hasta: null, desde: expect.any(String) }]);
  expect(await M.Etapa.countDocuments()).toBe(0);
  await pedir('put', ruta('ana'), 'jefa', { roles: ['entrenador'], inicios: { entrenador: '2021-04-01' } });
  expect(await trayectoria()).toMatchObject([{ hasta: null, desde: '2021-04-01T00:00:00.000Z' }]);
  await M.Etapa.deleteMany({});
  await pedir('delete', ruta('ana'), 'jefa');
  const [e] = await trayectoria();
  expect(new Date(e.desde).getTime()).toBeLessThan(hace(199).getTime());
  expect(e.hasta).toBeTruthy();
});

it('quien administra también puede figurar como DT, y se corrige la fecha de inicio', async () => {
  const suya = await M.Jugador.create({ nombre: 'Jefa', creadoPor: 'jefa', userId: 'jefa' });
  const mal = [{ entrenador: '2999-01-01' }, { entrenador: 'ayer' }, { jugador: '2024-01-01' }, 'x'];
  for (const inicios of mal) expect((await pedir('post', ruta(), 'jefa', { usuarioId: 'jefa', roles: ['entrenador'], inicios })).status).toBe(400);
  expect(await M.Miembro.countDocuments()).toBe(0);
  expect((await pedir('post', ruta(), 'ana', { usuarioId: 'ana', roles: ['entrenador'] })).status).toBe(403);
  expect((await pedir('post', ruta(), 'jefa', { usuarioId: 'jefa', roles: ['entrenador'], inicios: { entrenador: '2023-03-01' } })).status).toBe(201);
  expect(await trayectoria(suya)).toMatchObject([{ cargo: 'Director técnico', desde: '2023-03-01T00:00:00.000Z' }]);
  await pedir('put', ruta('jefa'), 'jefa', { roles: ['entrenador'], inicios: { entrenador: '2022-05-10' } });
  expect((await pedir('get', ruta(), 'jefa')).body.miembros[0].inicios).toEqual({ entrenador: '2022-05-10T00:00:00.000Z' });
});

it('cuenta los partidos del equipo en ese período y une el contrato con el staff', async () => {
  const rival = await M.Equipo.create({ nombre: 'Marvin', creadoPor: 'x' });
  await M.Contrato.create({ jugador: ficha._id, equipo: osos._id, rol: 'entrenador', origen: 'equipo', creadoPor: 'jefa', desde: hace(300), hasta: hace(100) });
  await M.Contrato.create({ jugador: ficha._id, equipo: osos._id, rol: 'jugador', origen: 'equipo', creadoPor: 'jefa', desde: hace(900) });
  await M.Miembro.create({ equipo: osos._id, usuarioId: 'ana', roles: ['entrenador'], creadoPor: 'jefa' });
  await M.Etapa.updateMany({}, { $set: { desde: hace(110) } });
  const jugar = (dias, local, l, v, estado = 'finalizado') => ({
    fecha: hace(dias), estado, equipoLocal: local._id, equipoVisitante: (local === osos ? rival : osos)._id, marcadorLocal: l, marcadorVisitante: v, modalidad: 'Foam', categoria: 'Mixto', creadoPor: 'x',
  });
  await M.Partido.collection.insertMany([jugar(500, osos, 3, 0), jugar(250, osos, 3, 1), jugar(105, rival, 3, 1), jugar(50, rival, 1, 1), jugar(2, rival, 0, 2), jugar(1, osos, 0, 0, 'programado')]);

  const lista = await trayectoria();
  expect(lista).toHaveLength(1);
  expect(lista[0]).toMatchObject({ cargo: 'Director técnico', hasta: null, partidos: 4, ganados: 2, empatados: 1, perdidos: 1 });
  expect(JSON.stringify(lista)).not.toMatch(/@|usuarioId/);
});

it('separa etapas con una pausa larga', () => {
  const e = (desde, hasta, equipo = 'a') => ({ equipo, rol: 'entrenador', cargo: 'Entrenador', desde: hace(desde), hasta: hasta === null ? null : hace(hasta) });
  expect(unirEtapas([e(900, 700), e(690, 600), e(300, null), e(200, 100), e(800, 650, 'b')])).toHaveLength(3);
});

it('una ficha sin dueño ni contratos no tiene trayectoria', async () => {
  const libre = await M.Jugador.create({ nombre: 'Otra', creadoPor: 'jefa' });
  expect(await trayectoria(libre)).toEqual([]);
  expect((await pedir('get', `/jugadores/${osos._id}/trayectoria-staff`)).status).toBe(404);
});
