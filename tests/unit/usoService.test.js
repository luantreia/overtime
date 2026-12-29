import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import UsoDiario from '../../src/models/UsoDiario.js';
import Usuario from '../../src/models/Usuario.js';
import usuarios from '../../src/routes/usuarios.js';
import dashboard from '../../src/routes/dashboard.js';
import sesion from '../../src/routes/sesion.js';
import { signAccessToken, signRefreshToken } from '../../src/utils/jwt.js';
import { activosPorSemana, diaDe, lunesDe, registrarUso, ultimosAccesos } from '../../src/services/usoService.js';

const MANAGER = 'https://manager.overtimedodgeball.com';
const pedido = (headers, extra = {}) => ({ method: 'GET', originalUrl: '/api/equipos', headers, ...extra });
// registrarUso no se espera en producción; se da tiempo a que la escritura llegue.
const asentar = () => new Promise((r) => { setTimeout(r, 150); });

let mongo;
let n = 0;
const crear = (rol = 'lector') => {
  n += 1;
  return Usuario.create({ _id: `u${n}`, email: `u${n}@x.com`, nombre: `U${n}`, rol });
};

const app = express();
app.use(express.json());
app.use('/api/usuarios', usuarios);
app.use('/api/dashboard', dashboard);
app.use('/api/sesion', sesion);

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await UsoDiario.init();
}, 60000);
afterEach(async () => {
  await asentar();
  await Promise.all([UsoDiario.deleteMany({}), Usuario.deleteMany({})]);
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test('el día y la semana son en hora argentina, de lunes a domingo', () => {
  expect(diaDe(new Date('2026-12-28T02:00:00Z'))).toBe('2026-12-27');
  expect(lunesDe('2026-12-27')).toBe('2026-12-21');
  expect(lunesDe('2026-12-28')).toBe('2026-12-28');
  expect(lunesDe('2027-01-01')).toBe('2026-12-28');
});

test('identifica la app por Origin o Referer y no anota lo desconocido', async () => {
  await registrarUso(pedido({ origin: MANAGER }), 'a');
  await registrarUso(pedido({ referer: 'https://overtime-dt.vercel.app/equipo/1' }), 'a');
  for (const h of [{}, { origin: 'http://localhost:3000' }, { origin: 'null' }, { origin: 'https://evil.com' }]) {
    expect(registrarUso(pedido(h), 'a')).toBeUndefined();
  }
  expect(Object.keys((await ultimosAccesos()).a).sort()).toEqual(['dt', 'manager']);
});

test('las consultas automáticas no cuentan, las acciones sí', async () => {
  const h = { origin: MANAGER };
  for (const originalUrl of ['/api/solicitudes-edicion?estado=pendiente', '/api/notificaciones', '/api/plaza/lobbies']) {
    expect(registrarUso(pedido(h, { originalUrl }), 'b')).toBeUndefined();
  }
  await registrarUso(pedido(h, { method: 'POST', originalUrl: '/api/plaza/lobbies' }), 'b');
  expect(await UsoDiario.countDocuments()).toBe(1);
});

test('escribe a lo sumo cada 10 minutos, y un documento por día', async () => {
  const en = (iso) => registrarUso(pedido({ origin: MANAGER }), 'c', new Date(iso));
  await en('2026-12-29T15:00:00Z');
  expect(en('2026-12-29T15:09:00Z')).toBeUndefined();
  await en('2026-12-29T15:11:00Z');
  await en('2026-12-30T15:00:00Z');
  const filas = await UsoDiario.find().sort('dia').lean();
  expect(filas.map((f) => [f.dia, f.ultimoAcceso.toISOString()])).toEqual([
    ['2026-12-29', '2026-12-29T15:11:00.000Z'], ['2026-12-30', '2026-12-30T15:00:00.000Z'],
  ]);
});

test('cuenta personas distintas por semana, sin administradores ni semanas previas a la medición', async () => {
  const [a, b, jefe] = [await crear(), await crear(), await crear('admin')];
  const uso = (u, app_, dia) => ({ usuario: u._id, app: app_, dia, ultimoAcceso: new Date(`${dia}T15:00:00Z`) });
  await UsoDiario.insertMany([
    uso(a, 'public', '2026-12-16'),
    uso(a, 'manager', '2026-12-28'), uso(a, 'manager', '2026-12-29'), uso(a, 'dt', '2026-12-29'),
    uso(b, 'manager', '2026-12-29'), uso(jefe, 'admin', '2026-12-29'),
  ]);
  const { desde, semanas } = await activosPorSemana(8, new Date('2026-12-29T15:00:00Z'));
  expect(desde).toBe('2026-12-16');
  expect(semanas.map((s) => [s.inicio, s.total])).toEqual([['2026-12-28', 2], ['2026-12-21', 0], ['2026-12-14', 1]]);
  expect(semanas[0]).toMatchObject({ enCurso: true, porApp: { manager: 2, dt: 1, admin: 0 } });
});

test('de punta a punta: abrir una app queda en la lista de usuarios y en el dashboard', async () => {
  const [ana, jefe] = [await crear(), await crear('admin')];
  await request(app).post('/api/sesion').set('Origin', MANAGER).send({ refreshToken: signRefreshToken(ana) }).expect(200);
  await asentar();

  const get = (ruta, u) => request(app).get(ruta).set('Authorization', `Bearer ${signAccessToken(u)}`);
  const lista = await get('/api/usuarios/admin/lista', jefe).expect(200);
  expect(lista.body.find((u) => u._id === ana._id).accesos.manager).toBeTruthy();
  expect(lista.body.find((u) => u._id === jefe._id).accesos).toEqual({});

  expect((await get('/api/dashboard/uso', jefe).expect(200)).body.semanas[0].total).toBe(1);
  await get('/api/dashboard/uso', ana).expect(403);
});

test('al borrar la cuenta se borra su registro de uso', async () => {
  const ana = await crear();
  await request(app).delete('/api/usuarios/eliminar').set('Origin', MANAGER).set('Authorization', `Bearer ${signAccessToken(ana)}`).expect(200);
  await asentar();
  expect(await UsoDiario.countDocuments({ usuario: ana._id })).toBe(0);
});
