import { jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_ACCESS_SECRET ||= 'secreto-de-prueba';
process.env.JWT_REFRESH_SECRET ||= 'secreto-de-prueba-2';
process.env.JWT_SECRET ||= 'secreto-de-prueba-3';
const { signAccessToken } = await import('../../src/utils/jwt.js');
const { default: rutas } = await import('../../src/routes/tvInteraccion.js');
const { ReproduccionesTv, VistaTv, MeGustaTv } = await import('../../src/models/Video/InteraccionVideoTv.js');
const { default: Video } = await import('../../src/models/Video/Video.js');
const { default: Usuario } = await import('../../src/models/Usuario.js');
const { setIo } = await import('../../src/services/socketRegistry.js');
const { registerPresenciaTvSockets, presenciaVisible } = await import('../../src/sockets/presenciaTvSockets.js');

const partido = '64b000000000000000000001';
const suelto = '64b000000000000000000002';
const nav = (n) => `navegador-de-prueba-${n}`;
let mongo;
const app = express().use(express.json()).use('/api/tv', rutas);
const auth = (id) => `Bearer ${signAccessToken({ _id: id, rol: 'lector', email: `${id}@x.com` })}`;
const ver = (item, navegador, uid) => {
  const r = request(app).post(`/api/tv/videos/${item}/vistas`);
  return (uid ? r.set('Authorization', auth(uid)) : r).send({ navegador });
};
const gusta = (metodo, item, uid) => request(app)[metodo](`/api/tv/videos/${item}/me-gusta`).set('Authorization', auth(uid));
const numeros = async () => (await request(app).get('/api/tv/estadisticas')).body;

beforeAll(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
}, 60000);
afterAll(async () => { setIo(null); await mongoose.disconnect(); await mongo?.stop(); });
beforeEach(async () => {
  await Promise.all([Video, Usuario, ReproduccionesTv, VistaTv, MeGustaTv].map((M) => M.deleteMany({})));
  await Promise.all([ReproduccionesTv.init(), VistaTv.init(), MeGustaTv.init()]);
  await Usuario.create(['ana', 'beto'].map((id) => ({ _id: id, email: `${id}@x.com`, nombre: id })));
  await Video.create([{ youtubeId: 'aaaaaaaaaaa', partido }, { _id: suelto, youtubeId: 'bbbbbbbbbbb' }]);
});

test('una reproducción por persona, video y día', async () => {
  expect((await ver(partido, nav(1))).body).toEqual({ contada: true });
  expect((await ver(partido, nav(1))).body).toEqual({ contada: false });
  await ver(partido, nav(2));
  await ver(partido, nav(2), 'ana'); // con cuenta vale la cuenta, no el navegador
  await ver(partido, nav(3), 'ana');
  await ver(suelto, nav(1));
  expect(await numeros()).toEqual({ [partido]: { vistas: 3, meGusta: 0 }, [suelto]: { vistas: 1, meGusta: 0 } });

  await VistaTv.updateMany({}, { $set: { dia: '2020-01-01' } });
  expect((await ver(partido, nav(1))).body).toEqual({ contada: true });
});

test('muchas primeras reproducciones a la vez no se pierden', async () => {
  await Promise.all(Array.from({ length: 12 }, (_, i) => ver(partido, nav(i))));
  expect((await numeros())[partido].vistas).toBe(12);
});

test('reproducciones: rechaza anónimos sin navegador y videos que no están en la TV', async () => {
  expect((await ver(partido)).status).toBe(400);
  expect((await ver(partido, { $gt: '' })).status).toBe(400);
  expect((await ver('cualquiera', nav(1))).status).toBe(400);
  expect((await ver('64b0000000000000000000ff', nav(1))).status).toBe(404);
  expect(await numeros()).toEqual({});
});

test('me gusta: pide cuenta, es uno por persona y se puede sacar', async () => {
  expect((await request(app).put(`/api/tv/videos/${partido}/me-gusta`)).status).toBe(401);
  expect((await gusta('put', partido, 'fantasma')).status).toBe(401);
  await Promise.all([gusta('put', partido, 'ana'), gusta('put', partido, 'ana')]);
  expect((await gusta('put', partido, 'beto')).body).toEqual({ gusta: true, meGusta: 2 });
  await gusta('put', suelto, 'ana');
  expect((await request(app).get('/api/tv/me-gusta').set('Authorization', auth('ana'))).body).toEqual([suelto, partido]);
  expect((await gusta('delete', partido, 'ana')).body).toEqual({ gusta: false, meGusta: 1 });
  expect((await gusta('delete', partido, 'ana')).body).toEqual({ gusta: false, meGusta: 1 });
});

test('presencia: personas y no pestañas, visible desde 3, y se descuenta al salir', () => {
  jest.useFakeTimers();
  const avisos = [];
  setIo({ to: () => ({ emit: (evento, datos) => avisos.push(datos.salas) }) });
  const conectar = (id) => {
    const h = {};
    registerPresenciaTvSockets({ id, on: (e, f) => { h[e] = f; }, join: () => {}, leave: () => {} });
    return h;
  };
  const [a, a2, b, c] = ['a', 'a2', 'b', 'c'].map(conectar);
  a['tv:mirar']({ salas: ['tv'], navegador: nav(1) });
  a2['tv:mirar']({ salas: ['tv'], navegador: nav(1) });
  b['tv:mirar']({ salas: ['tv'], navegador: nav(2) });
  jest.advanceTimersByTime(3000);
  expect(avisos).toEqual([]); // tres conexiones, dos personas

  const respuesta = jest.fn();
  c['tv:mirar']({ salas: ['tv', 'vivo:aaaaaaaaaaa'], navegador: nav(3) }, respuesta);
  expect(respuesta).toHaveBeenCalledWith({ ok: true, salas: { tv: 3 } });
  c['tv:mirar']({ salas: ['otra-cosa'], navegador: nav(3) }, respuesta);
  c['tv:mirar'](null, respuesta);
  expect(respuesta).toHaveBeenLastCalledWith({ ok: false });
  jest.advanceTimersByTime(3000);
  expect(avisos).toEqual([{ tv: 3 }]);

  c.disconnect();
  jest.advanceTimersByTime(3000);
  expect(avisos).toEqual([{ tv: 3 }, {}]);
  [a, a2, b].forEach((s) => s.disconnect());
  expect(presenciaVisible()).toEqual({});
  jest.useRealTimers();
});
