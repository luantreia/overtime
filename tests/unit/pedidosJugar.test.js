import { jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_ACCESS_SECRET ||= 'secreto-de-prueba';
process.env.JWT_REFRESH_SECRET ||= 'secreto-de-prueba-2';
process.env.JWT_SECRET ||= 'secreto-de-prueba-3';
delete process.env.PEDIDOS_JUGAR_MAIL;
const mail = jest.fn(async () => ({ delivered: true }));
const real = await import('../../src/services/mailService.js');
jest.unstable_mockModule('../../src/services/mailService.js', () => ({ ...real, enviarMailPedidoJugar: mail }));
const { signAccessToken } = await import('../../src/utils/jwt.js');
const { default: rutas } = await import('../../src/routes/pedidosJugar.js');
const { default: PedidoJugar } = await import('../../src/models/PedidoJugar.js');
const { default: Usuario } = await import('../../src/models/Usuario.js');
const { default: ActividadRecurrente } = await import('../../src/models/Actividad/ActividadRecurrente.js');
const { default: Actividad } = await import('../../src/models/Actividad/Actividad.js');
const { actividadParaIr } = await import('../../src/services/actividadParaIrService.js');
const { default: Sede } = await import('../../src/models/Sede/Sede.js');

let mongo;
let app;
const RUTA = '/api/pedidos-jugar';
const sofi = { nombre: 'Sofi', telefono: '11 2345-6789', zona: 'Palermo', experiencia: 'nunca' };
const pedir = (extra = {}) => request(app).post(RUTA).send({ ...sofi, ...extra });
const como = (r, id) => r.set('Authorization', `Bearer ${signAccessToken({ _id: id, rol: 'admin', email: `${id}@x.com` })}`);
const esperarAviso = () => new Promise((r) => { setTimeout(r, 100); });

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = express().set('trust proxy', 1).use(express.json()).use(RUTA, rutas);
}, 60000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });
beforeEach(async () => {
  mail.mockClear();
  await Promise.all([PedidoJugar, Usuario, Sede, ActividadRecurrente, Actividad].map((M) => M.deleteMany({})));
  await Usuario.create([{ _id: 'jefe', email: 'jefe@x.com', nombre: 'J', rol: 'admin' }, { _id: 'ana', email: 'ana@x.com', nombre: 'A' }]);
});

test('sin cuenta: se guarda, avisa sólo al admin y el teléfono no va en el mail', async () => {
  const sede = await Sede.create({ nombre: 'Moran', creadoPor: 'jefe' });
  const r = await pedir({ sede: String(sede._id), estado: 'vino', nota: 'x' });
  expect([r.status, r.body]).toEqual([201, { ok: true }]);
  await esperarAviso();
  expect(await PedidoJugar.findOne().lean()).toMatchObject({ nombre: 'Sofi', telefono: '1123456789', estado: 'nuevo', nota: '', sede: sede._id });
  expect(mail.mock.calls).toEqual([[{ to: 'jefe@x.com', nombre: 'Sofi', zona: 'Palermo', sede: 'Moran', actividad: null }]]);
});

test('mandarlo dos veces actualiza el pedido y no avisa de nuevo', async () => {
  await pedir();
  await pedir({ zona: 'Morón' });
  await esperarAviso();
  expect(await PedidoJugar.find().lean()).toMatchObject([{ zona: 'Morón' }]);
  expect(mail).toHaveBeenCalledTimes(1);
});

test('rechaza datos malos y descarta a los bots', async () => {
  for (const malo of [{ nombre: ' ' }, { nombre: { $gt: '' } }, { telefono: '123' }, { telefono: 'llamame' }, { zona: '' }, { experiencia: 'otra' }]) {
    expect((await pedir(malo)).status).toBe(400);
  }
  expect((await pedir({ sitio: 'http://spam' })).status).toBe(201);
  expect(await PedidoJugar.countDocuments()).toBe(0);
});

test('sólo el admin ve, cambia y borra pedidos', async () => {
  const p = await PedidoJugar.create(sofi);
  const una = `${RUTA}/${p._id}`;
  expect((await request(app).get(RUTA)).status).toBe(401);
  // El rol sale de la base, aunque el token diga admin.
  for (const r of [request(app).get(RUTA), request(app).patch(una).send({ estado: 'vino' }), request(app).delete(una)]) {
    expect((await como(r, 'ana')).status).toBe(403);
  }
  expect((await como(request(app).patch(una), 'jefe').send({ estado: 'inventado' })).status).toBe(400);
  expect((await como(request(app).patch(una), 'jefe').send({ estado: 'derivado', nota: 'Moran' })).body).toMatchObject({ estado: 'derivado', nota: 'Moran' });
  expect((await como(request(app).get(`${RUTA}?estado=nuevo`), 'jefe')).body).toMatchObject({ items: [], conteo: { derivado: 1 } });
  await como(request(app).delete(una), 'jefe');
  expect(await PedidoJugar.countDocuments()).toBe(0);
});

test('embudo: quien volvió también vino, y el mes no cuenta los pedidos viejos', async () => {
  await PedidoJugar.create([
    { ...sofi, estado: 'nuevo' }, { ...sofi, estado: 'no_vino', origen: 'redes' },
    { ...sofi, estado: 'vino', origen: 'amigo' }, { ...sofi, estado: 'volvio', origen: 'amigo' },
    { ...sofi, estado: 'volvio', createdAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000) },
  ]);
  const { embudo } = (await como(request(app).get(RUTA), 'jefe')).body;
  expect(embudo.mes).toEqual({ pedidos: 4, contactados: 3, vinieron: 2, volvieron: 1, porAmigo: 2, conOrigen: 3 });
  expect(embudo.siempre).toMatchObject({ pedidos: 5, vinieron: 3, volvieron: 2 });
});

test('cómo nos encontró es opcional, y un valor raro no traba el pedido', async () => {
  await pedir({ origen: 'amigo' });
  await pedir({ telefono: '1199998888', origen: { $gt: '' } });
  expect((await PedidoJugar.find().sort({ createdAt: 1 }).lean()).map((p) => p.origen)).toEqual(['amigo', '']);
});

const semanal = (extra = {}) => ActividadRecurrente.create({ nombre: 'Recreativo', tipo: 'recreativo', diaSemana: 'lunes', horaInicio: '23:00', horaFin: '00:30', creadoPor: 'jefe', ...extra });
// Lunes 22:00 en Argentina: la de esta noche todavía no empezó.
const LUNES_TARDE = new Date('2027-01-04T22:00:00-03:00');

test('la fecha a la que se puede ir: la pedida si vale, y si no la próxima', async () => {
  const a = await semanal();
  const ver = async (dia, ahora = LUNES_TARDE) => (await actividadParaIr(String(a._id), dia, ahora)).dia;
  expect(await ver('2027-01-11')).toBe('2027-01-11');
  expect(await ver(undefined)).toBe('2027-01-04');
  expect(await ver('2026-12-28')).toBe('2027-01-04'); // ya pasó
  expect(await ver('2027-01-12')).toBe('2027-01-04'); // es martes
  expect(await ver('2027-01-04', new Date('2027-01-05T01:00:00-03:00'))).toBe('2027-01-11'); // ya terminó
  const { inicio, fin } = await actividadParaIr(String(a._id), '2027-01-11', LUNES_TARDE);
  expect([inicio.toISOString(), fin.toISOString()]).toEqual(['2027-01-12T02:00:00.000Z', '2027-01-12T03:30:00.000Z']);
});

test('no se ofrece lo cerrado, lo oculto, lo pausado, las jornadas ni los entrenamientos de equipos', async () => {
  for (const extra of [{ abiertoA: 'inscriptos' }, { visibilidadPublica: false }, { activa: false }, { tipo: 'jornada' }, { equipo: new mongoose.Types.ObjectId(), abierto: true }]) {
    const a = await semanal(extra);
    expect((await request(app).get(`${RUTA}/actividad/${a._id}`)).status).toBe(404);
  }
  const vieja = await Actividad.create({ nombre: 'Copa', tipo: 'evento', fechaInicio: new Date('2020-01-01'), fechaFin: new Date('2020-01-02'), creadoPor: 'jefe' });
  expect((await request(app).get(`${RUTA}/actividad/${vieja._id}`)).status).toBe(404);
  expect((await request(app).get(`${RUTA}/actividad/nada`)).status).toBe(404);
});

test('pedir ir a una actividad: sin barrio, con su sede, y otra fecha es otro pedido', async () => {
  const sede = await Sede.create({ nombre: 'Moran', direccion: 'Calle 1', creadoPor: 'jefe' });
  const a = await semanal({ sede: sede._id });
  const { body } = await request(app).get(`${RUTA}/actividad/${a._id}`);
  expect(body).toMatchObject({ nombre: 'Recreativo', horaInicio: '23:00', sede: { nombre: 'Moran', direccion: 'Calle 1' } });
  const ir = (dia) => pedir({ zona: undefined, actividad: { id: String(a._id), dia } });
  const otra = new Date(Date.parse(`${body.dia}T00:00:00Z`) + 7 * 86400000).toISOString().slice(0, 10);
  for (const dia of [body.dia, body.dia, otra]) expect((await ir(dia)).status).toBe(201);
  expect((await ir('2020-01-06')).status).toBe(409);
  await esperarAviso();
  const pedidos = await PedidoJugar.find().sort({ createdAt: 1 }).lean();
  expect(pedidos.map((p) => p.actividad.dia)).toEqual([body.dia, otra]);
  expect(pedidos[0]).toMatchObject({ zona: '', sede: sede._id, actividad: { id: a._id, nombre: 'Recreativo', horaInicio: '23:00' } });
  expect(mail).toHaveBeenCalledTimes(2);
});

test('frena los envíos en cadena desde una misma conexión', async () => {
  const estados = [];
  for (let i = 0; i < 21; i += 1) estados.push((await pedir({ sitio: 'x' }).set('X-Forwarded-For', '9.9.9.9')).status);
  expect(estados.slice(0, 20).every((s) => s === 201)).toBe(true);
  expect(estados[20]).toBe(429);
});
