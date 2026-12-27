import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import Usuario from '../../src/models/Usuario.js';
import sesion from '../../src/routes/sesion.js';
import { signAccessToken, signRefreshToken } from '../../src/utils/jwt.js';

const MANAGER = 'https://manager.overtimedodgeball.com';
const ana = { _id: 'u1', email: 'ana@x.com', nombre: 'Ana', rol: 'lector' };
const app = express();
app.use(express.json());
app.use('/api/sesion', sesion);
const abrir = (body = {}, { origin = MANAGER, cookie } = {}) => {
  const r = request(app).post('/api/sesion').set('Origin', origin);
  if (cookie) r.set('Cookie', cookie);
  return r.send(body);
};
const cookieDe = (res) => res.headers['set-cookie']?.[0] ?? '';

let buscar;
beforeEach(() => {
  buscar = jest.spyOn(Usuario, 'findById').mockImplementation((id) => ({ lean: async () => (id === 'u1' ? ana : null) }));
});
afterEach(() => jest.restoreAllMocks());

test('el login deja la cookie y otra app entra sólo con ella', async () => {
  const login = await abrir({ refreshToken: signRefreshToken(ana) });
  expect(login.status).toBe(200);
  const cookie = cookieDe(login);
  for (const parte of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Domain=overtimedodgeball.com', 'Path=/api/sesion']) expect(cookie).toContain(parte);

  const otra = await abrir({}, { origin: 'https://overtimedodgeball.com', cookie: `otra=1; ${cookie.split(';')[0]}` });
  expect(otra.body.sesion.user).toMatchObject({ id: 'u1', nombre: 'Ana' });
  expect(otra.body.sesion.accessToken).toBeTruthy();
  expect(JSON.stringify(otra.body)).not.toContain('passwordHash');
});

test('sin cookie no hay sesión, y no es un error', async () => {
  const res = await abrir();
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ sesion: null });
});

test('rechaza un token inválido o que no es de refresh', async () => {
  expect((await abrir({ refreshToken: 'cualquiera' })).status).toBe(401);
  expect((await abrir({ refreshToken: signAccessToken(ana) })).status).toBe(401);
  expect((await abrir({ refreshToken: { $ne: null } })).status).toBe(400);
});

test('una cookie vencida o de un usuario borrado se limpia', async () => {
  for (const valor of ['rota', signRefreshToken({ _id: 'borrado' })]) {
    const res = await abrir({}, { cookie: `overtime_sesion=${valor}` });
    expect(res.body).toEqual({ sesion: null });
    expect(cookieDe(res)).toMatch(/overtime_sesion=;.*1970/);
  }
});

test('si falla la base no se pierde la sesión', async () => {
  buscar.mockImplementation(() => ({ lean: async () => { throw new Error('sin base'); } }));
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const res = await abrir({}, { cookie: `overtime_sesion=${signRefreshToken(ana)}` });
  expect(res.status).toBe(500);
  expect(cookieDe(res)).toBe('');
});

test('sólo atiende a las apps del dominio propio', async () => {
  const cookie = `overtime_sesion=${signRefreshToken(ana)}`;
  for (const origin of ['https://evil.com', 'https://overtimedodgeball.com.evil.com', 'http://localhost:3000', 'https://overtime-public.vercel.app']) {
    expect((await abrir({}, { origin, cookie })).status).toBe(403);
  }
  expect((await request(app).post('/api/sesion').set('Cookie', cookie).send({})).status).toBe(403);
});

test('cerrar borra la cookie', async () => {
  const res = await request(app).delete('/api/sesion').set('Origin', MANAGER);
  expect(res.status).toBe(204);
  expect(cookieDe(res)).toMatch(/overtime_sesion=;.*Domain=overtimedodgeball.com.*1970/);
});
