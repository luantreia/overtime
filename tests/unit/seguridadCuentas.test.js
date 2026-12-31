import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Usuario from '../../src/models/Usuario.js';
import TokenUsuario from '../../src/models/TokenUsuario.js';
import Competencia from '../../src/models/Competencia/Competencia.js';
import Temporada from '../../src/models/Competencia/Temporada.js';
import auth from '../../src/routes/auth.js';
import temporadas from '../../src/routes/Competencias/temporadas.js';
import verificarToken from '../../src/middleware/authMiddleware.js';
import { emailTexto } from '../../src/middleware/emailTexto.js';
import { crearLimiteOlvidePassword } from '../../src/middleware/limiteOlvidePassword.js';
import { documentacionHabilitada } from '../../src/config/documentacionApi.js';
import { signAccessToken, signRefreshToken } from '../../src/utils/jwt.js';

const CLAVE = 'Clave1234';
const app = express();
app.use(express.json());
app.use('/api/auth', auth);
app.use('/api/temporadas', temporadas);
app.get('/privado', verificarToken, (req, res) => res.json({ uid: req.user.uid }));

let mongo;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
beforeEach(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await Promise.all([Usuario, TokenUsuario, Competencia, Temporada].map((M) => M.deleteMany({})));
  await Usuario.create({ _id: 'ana', email: 'Ana@x.com', nombre: 'Ana', passwordHash: await bcrypt.hash(CLAVE, 4) });
});
afterEach(() => jest.restoreAllMocks());

const post = (ruta, body) => request(app).post(`/api/auth/${ruta}`).send(body);

test('un refresh token no sirve como access token', async () => {
  const con = (t) => request(app).get('/privado').set('Authorization', `Bearer ${t}`);
  expect((await con(signRefreshToken({ _id: 'ana' }))).status).toBe(401);
  expect((await con(signAccessToken({ _id: 'ana', rol: 'lector' }))).body).toEqual({ uid: 'ana' });
});

test('login y olvide-password rechazan operadores de Mongo; el login normal respeta mayúsculas', async () => {
  expect((await post('login', { email: { $ne: null }, password: CLAVE })).status).toBe(400);
  expect((await post('login', { email: 'Ana@x.com', password: { a: 1 } })).status).toBe(400);
  expect((await post('olvide-password', { email: { $ne: null } })).status).toBe(400);
  expect(await TokenUsuario.countDocuments()).toBe(0);
  expect((await post('login', { email: 'Ana@x.com', password: CLAVE })).status).toBe(200);
});

test('el email entra con cualquier mayúscula, y no se puede registrar dos veces', async () => {
  for (const email of ['ana@x.com', 'ANA@X.COM', ' Ana@x.com ']) expect((await post('login', { email, password: CLAVE })).status).toBe(200);
  expect((await post('login', { email: 'a.a@x.com', password: CLAVE })).status).toBe(401);
  expect((await post('login', { email: 'An.@x.com', password: CLAVE })).status).toBe(401);
  expect((await post('registro', { email: 'ana@X.com', password: CLAVE, nombre: 'Otra' })).status).toBe(409);

  // Si ya había dos cuentas que sólo difieren en eso, cada una entra con el suyo exacto.
  await Usuario.create({ _id: 'ana2', email: 'ana@x.com', nombre: 'Ana 2', passwordHash: await bcrypt.hash(CLAVE, 4) });
  expect((await post('login', { email: 'ana@x.com', password: CLAVE })).body.user.id).toBe('ana2');
  expect((await post('login', { email: 'ANA@x.com', password: CLAVE })).status).toBe(401);
});

test('emailTexto corta objetos y arrays, y deja pasar texto o ausencia', async () => {
  const mini = express().use(express.json()).use(emailTexto).post('/', (_req, res) => res.sendStatus(200));
  const estado = async (body) => (await request(mini).post('/').send(body)).status;
  expect(await estado({ email: { $gt: '' } })).toBe(400);
  expect(await estado({ email: ['a@x.com'] })).toBe(400);
  for (const body of [{ email: 'a@x.com' }, { email: null }, {}]) expect(await estado(body)).toBe(200);
  expect((await request(mini).post('/')).status).toBe(200);
});

test('olvide-password limita por email, sin importar mayúsculas, aunque responda 200', async () => {
  const mini = express().use(express.json())
    .post('/', ...crearLimiteOlvidePassword({ porEmail: 2, porIp: 4 }), (_req, res) => res.sendStatus(200));
  const pedir = async (email) => (await request(mini).post('/').send({ email })).status;
  expect([await pedir('a@x.com'), await pedir('A@x.com'), await pedir('a@x.com')]).toEqual([200, 200, 429]);
  expect(await pedir('b@x.com')).toBe(200);
  expect(await pedir('c@x.com')).toBe(429); // quinto pedido desde la misma IP
});

test('la ruta real de olvide-password aplica el límite', async () => {
  const estados = [];
  for (let i = 0; i < 6; i += 1) estados.push((await post('olvide-password', { email: 'nadie@x.com' })).status);
  expect(estados).toEqual([200, 200, 200, 200, 200, 429]);
});

describe('reset-password', () => {
  const crearToken = (token, ms = 60000) => TokenUsuario.create({
    usuario: 'ana', tipo: 'reset-password', expiresAt: new Date(Date.now() + ms),
    tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
  });

  test('de varios pedidos simultáneos con el mismo link, sólo uno cambia la contraseña', async () => {
    await crearToken('t1');
    const res = await Promise.all([1, 2, 3, 4].map((n) => post('reset-password', { token: 't1', password: `Nueva123${n}` })));
    expect(res.map((r) => r.status).sort()).toEqual([200, 400, 400, 400]);
  });

  test('una contraseña inválida no gasta el link, y uno vencido no sirve', async () => {
    await crearToken('t2');
    await crearToken('t3', -1000);
    expect((await post('reset-password', { token: 't2', password: 'corta' })).status).toBe(400);
    expect((await post('reset-password', { token: 't2', password: 'Nueva1234' })).status).toBe(200);
    expect((await post('reset-password', { token: 't3', password: 'Nueva1234' })).status).toBe(400);
  });
});

test('editar una temporada no la mueve de competencia ni cambia sus administradores', async () => {
  const propia = new mongoose.Types.ObjectId();
  await Competencia.collection.insertOne({ _id: propia, nombre: 'Propia', creadoPor: 'ana', administradores: ['ana'] });
  const t = await Temporada.create({ competencia: propia, nombre: '2026', creadoPor: 'ana', administradores: ['ana'] });
  const editar = (id, rol) => request(app).put(`/api/temporadas/${t._id}`)
    .set('Authorization', `Bearer ${signAccessToken({ _id: id, rol })}`)
    .send({ nombre: '2027', competencia: String(new mongoose.Types.ObjectId()), administradores: ['beto'], creadoPor: 'beto' });

  expect((await editar('ana', 'lector')).status).toBe(200);
  const guardada = await Temporada.findById(t._id).lean();
  expect(guardada).toMatchObject({ nombre: '2027', creadoPor: 'ana', administradores: ['ana'] });
  expect(String(guardada.competencia)).toBe(String(propia));
});

test('Swagger queda apagado en producción salvo que se pida', () => {
  expect(documentacionHabilitada({ NODE_ENV: 'production' })).toBe(false);
  expect(documentacionHabilitada({ NODE_ENV: 'production', ENABLE_API_DOCS: 'true' })).toBe(true);
  expect(documentacionHabilitada({})).toBe(true);
});
