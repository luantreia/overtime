import { jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_ACCESS_SECRET ||= 'secreto-de-prueba';
process.env.JWT_REFRESH_SECRET ||= 'secreto-de-prueba-2';
process.env.JWT_SECRET ||= 'secreto-de-prueba-3';
const { signAccessToken } = await import('../../src/utils/jwt.js');
const { default: chatRoutes } = await import('../../src/routes/chat.js');
const { default: MensajeChat } = await import('../../src/models/Chat/MensajeChat.js');
const { default: CanalTv } = await import('../../src/models/Video/CanalTv.js');
const { default: Video } = await import('../../src/models/Video/Video.js');
const { default: Usuario } = await import('../../src/models/Usuario.js');
const { setIo } = await import('../../src/services/socketRegistry.js');

let mongo;
const emitidos = [];
const app = express().use(express.json()).use('/api/chat', chatRoutes);
const token = (id, rol = 'lector') => `Bearer ${signAccessToken({ _id: id, rol, email: `${id}@x.com` })}`;
const como = (metodo, url, id) => request(app)[metodo](`/api/chat${url}`).set('Authorization', token(id));
const escribir = (id, texto, sala = 'tv') => como('post', `/${sala}/mensajes`, id).send({ texto });
const reportar = (id, mensaje) => como('post', `/mensajes/${mensaje}/reportes`, id);
const leer = (id) => (id ? como('get', '/tv/mensajes', id) : request(app).get('/api/chat/tv/mensajes'));

beforeAll(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  setIo({ to: (room) => ({ emit: (evento, datos) => emitidos.push({ room, evento, datos }) }) });
}, 60000);
afterAll(async () => { setIo(null); await mongoose.disconnect(); await mongo?.stop(); });
beforeEach(async () => {
  emitidos.length = 0;
  await mongoose.connection.db.dropDatabase();
  await Usuario.create([
    ...['ana', 'beto', 'caro', 'dani'].map((id) => ({ _id: id, email: `${id}@x.com`, nombre: id, emailVerificado: true })),
    { _id: 'sinmail', email: 's@x.com', nombre: 'Sin', emailVerificado: false },
    { _id: 'jefe', email: 'j@x.com', nombre: 'Jefe', emailVerificado: true, rol: 'admin' },
  ]);
});

test('se lee sin cuenta y nunca se exponen uids', async () => {
  const r = await escribir('ana', '  hola   gente ');
  expect(r.status).toBe(201);
  expect(r.body).toMatchObject({ texto: 'hola gente', nombre: 'ana', mio: true });
  expect(emitidos[0]).toMatchObject({ room: 'chat:tv', evento: 'chat:mensaje', datos: { mensaje: { mio: false } } });

  const anonimo = (await leer()).body;
  expect(anonimo).toHaveLength(1);
  expect(anonimo[0].mio).toBe(false);
  for (const m of [anonimo[0], emitidos[0].datos.mensaje]) {
    expect(m).not.toHaveProperty('usuario');
    expect(m).not.toHaveProperty('reportes');
  }
});

test('escribir pide cuenta (no email verificado), texto válido y no ir muy seguido', async () => {
  expect((await request(app).post('/api/chat/tv/mensajes').send({ texto: 'x' })).status).toBe(401);
  expect((await escribir('sinmail', 'hola')).status).toBe(201);
  expect((await escribir('ana', '   ')).status).toBe(400);
  expect((await escribir('ana', { $gt: '' })).status).toBe(400);
  expect((await escribir('ana', 'x'.repeat(301))).status).toBe(400);
  expect((await escribir('ana', 'uno')).status).toBe(201);
  expect((await escribir('ana', 'dos')).status).toBe(429);
});

test('salas: rechaza las inválidas y los vivos que no están al aire', async () => {
  expect((await escribir('ana', 'x', 'cualquiera')).status).toBe(400);
  expect((await escribir('ana', 'x', 'vivo:AAAAAAAAAAA')).status).toBe(404);
});

test('cada canal activo tiene su propio chat', async () => {
  const [foam, cloth, apagado] = await CanalTv.create([
    { nombre: 'Foam', slug: 'foam' }, { nombre: 'Cloth', slug: 'cloth' }, { nombre: 'Off', slug: 'off', activo: false },
  ]);
  expect((await escribir('ana', 'en foam', `canal:${foam._id}`)).status).toBe(201);
  const de = async (c) => (await request(app).get(`/api/chat/canal:${c._id}/mensajes`)).body.map((m) => m.texto);
  expect(await de(foam)).toEqual(['en foam']);
  expect(await de(cloth)).toEqual([]);
  expect((await leer()).body).toEqual([]);
  expect((await escribir('beto', 'x', `canal:${apagado._id}`)).status).toBe(404);
  expect((await escribir('beto', 'x', `canal:${new mongoose.Types.ObjectId()}`)).status).toBe(404);
});

test('on demand se comenta por partido o por video suelto, sólo si están en la TV', async () => {
  const partido = new mongoose.Types.ObjectId();
  const [camara, suelto, oculto] = await Video.create([
    { youtubeId: 'AAAAAAAAAAA', partido }, { youtubeId: 'BBBBBBBBBBB' }, { youtubeId: 'CCCCCCCCCCC', enTv: false },
  ]);
  expect((await escribir('ana', 'x', `video:${partido}`)).status).toBe(201);
  expect((await escribir('beto', 'x', `video:${suelto._id}`)).status).toBe(201);
  // La cámara de un partido se comenta en la sala del partido, no en una aparte.
  expect((await escribir('caro', 'x', `video:${camara._id}`)).status).toBe(404);
  expect((await escribir('caro', 'x', `video:${oculto._id}`)).status).toBe(404);
});

test('1 reporte deja aviso, repetir no suma, 3 cuentas lo borran', async () => {
  const id = (await escribir('ana', 'algo feo')).body._id;
  expect((await reportar('ana', id)).status).toBe(400);
  const sinMail = await reportar('sinmail', id);
  expect(sinMail.status).toBe(403);
  expect(sinMail.body.codigo).toBe('email_sin_verificar');

  expect((await reportar('beto', id)).body.estado).toBe('reportado');
  expect((await reportar('beto', id)).body.estado).toBe('reportado');
  expect((await leer('beto')).body[0]).toMatchObject({ estado: 'reportado', yaReporte: true });
  expect((await reportar('caro', id)).body.estado).toBe('reportado');
  expect((await reportar('dani', id)).body.estado).toBe('borrado');

  expect((await leer()).body).toEqual([]);
  expect((await reportar('jefe', id)).status).toBe(404);
  expect(emitidos.map((e) => e.evento)).toEqual(['chat:mensaje', 'chat:reportado', 'chat:reportado', 'chat:borrado']);
});

test('tres reportes simultáneos cuentan los tres', async () => {
  const id = (await escribir('ana', 'algo feo')).body._id;
  await Promise.all(['beto', 'caro', 'dani'].map((u) => reportar(u, id)));
  const m = await MensajeChat.findById(id).lean();
  expect(m.estado).toBe('borrado');
  expect(m.reportes.sort()).toEqual(['beto', 'caro', 'dani']);
});

test('borra el autor o el Super Admin, nadie más', async () => {
  const uno = (await escribir('ana', 'uno')).body._id;
  const dos = (await escribir('beto', 'dos')).body._id;
  expect((await como('delete', `/mensajes/${uno}`, 'beto')).status).toBe(404);
  expect((await como('delete', `/mensajes/${uno}`, 'ana')).status).toBe(204);
  expect((await como('delete', `/mensajes/${dos}`, 'jefe')).status).toBe(204);
  expect((await leer()).body).toEqual([]);
});
