import { jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_ACCESS_SECRET ||= 'secreto-de-prueba';
process.env.JWT_REFRESH_SECRET ||= 'secreto-de-prueba-2';
process.env.JWT_SECRET ||= 'secreto-de-prueba-3';
delete process.env.YOUTUBE_API_KEY;
const { signAccessToken } = await import('../../src/utils/jwt.js');
const { default: rutasOrg } = await import('../../src/routes/tvOrganizacion.js');
const { default: rutasTv } = await import('../../src/routes/tv.js');
const { default: rutasVideos } = await import('../../src/routes/videos.js');
const { default: Video } = await import('../../src/models/Video/Video.js');
const { default: CanalTv } = await import('../../src/models/Video/CanalTv.js');
const { default: Usuario } = await import('../../src/models/Usuario.js');
await import('../../src/models/Competencia/Fase.js').catch(() => {});

const app = express().use(express.json())
  .use('/api/tv/organizaciones/:organizacionId', rutasOrg).use('/api/tv', rutasTv).use('/api/videos', rutasVideos);
const auth = (id) => `Bearer ${signAccessToken({ _id: id, rol: 'lector', email: `${id}@x.com` })}`;
const pedir = (metodo, ruta, uid, body) => request(app)[metodo](ruta).set('Authorization', auth(uid)).send(body);
const canal = (metodo, resto = '', body, uid = 'ana') => pedir(metodo, `/api/tv/organizaciones/${moran}${resto}`, uid, body);
const tv = async () => (await request(app).get('/api/tv/videos')).body;

const id = (n) => new mongoose.Types.ObjectId(`64b0000000000000000000${n}`);
const [moran, liga, equipoMoran, seleccion, rival, comp, compMoran] = [10, 11, 12, 13, 14, 15, 16].map(id);
const CUENTA = 'UCaaaaaaaaaaaaaaaaaaaaaa';
let n = 0;
const yt = () => `v${String(++n).padStart(10, '0')}`;
const crudo = (coleccion, docs) => mongoose.connection.collection(coleccion).insertMany(docs);
/** Partido jugado en la liga (de otra organización), con video. */
const partidoConVideo = async (local, visitante, extra = {}) => {
  const _id = new mongoose.Types.ObjectId();
  await crudo('partidos', [{ _id, equipoLocal: local, equipoVisitante: visitante, competencia: comp, fecha: new Date() }]);
  return Video.create({ youtubeId: yt(), partido: _id, competencia: comp, organizacion: liga, duracion: 600, ...extra });
};

let mongo;
const fetchReal = global.fetch;
beforeAll(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
}, 60000);
afterAll(async () => { global.fetch = fetchReal; await mongoose.disconnect(); await mongo?.stop(); });
beforeEach(async () => {
  global.fetch = jest.fn(async () => ({ ok: false, status: 500, text: async () => '', json: async () => ({}) }));
  await mongoose.connection.db.dropDatabase();
  await Promise.all([Video.init(), CanalTv.init()]);
  await CanalTv.syncIndexes();
  await Usuario.create([{ _id: 'ana', email: 'ana@x.com', nombre: 'ana' }, { _id: 'beto', email: 'beto@x.com', nombre: 'beto' }, { _id: 'admin', email: 'a@x.com', nombre: 'admin', rol: 'admin' }]);
  await crudo('organizacions', [{ _id: moran, nombre: 'Club Morán', creadoPor: 'ana', activa: true }, { _id: liga, nombre: 'Liga', creadoPor: 'beto', activa: true }]);
  await crudo('equipos', [{ _id: equipoMoran, nombre: 'Morán' }, { _id: seleccion, nombre: 'Argentina', tipo: 'seleccion' }, { _id: rival, nombre: 'Rival' }]);
  await crudo('competencias', [{ _id: comp, nombre: 'Liga 2026', organizacion: liga }, { _id: compMoran, nombre: 'Copa Morán', organizacion: moran }]);
  await crudo('afiliacions', [equipoMoran, seleccion].map((equipo) => ({ organizacion: moran, equipo, estado: 'activa', vigente: true, clave: `${moran}:${equipo}` })));
});

test('se arma solo con los partidos de sus equipos y selecciones en competencias ajenas, desde 5 videos', async () => {
  for (let i = 0; i < 3; i++) await partidoConVideo(equipoMoran, rival);
  await partidoConVideo(rival, seleccion);
  const ajeno = await partidoConVideo(rival, rival);
  let r = await tv();
  expect(r.canales.map((c) => c.nombre)).toEqual(['Liga']); // la liga llegó a 5; Morán tiene 4
  await Video.create({ youtubeId: yt(), competencia: compMoran, duracion: 600 });
  r = await tv();
  const c = r.canales.find((x) => x.slug === 'club-moran');
  expect(c._id).toBe(String(moran));
  expect(c.ids).toHaveLength(5);
  expect(c.ids).not.toContain(String(ajeno.partido));
  // Al sacar un equipo baja del mínimo y deja de verse solo.
  const g = await canal('put', '', { equiposExcluidos: [String(seleccion)] });
  expect(g.body).toMatchObject({ estado: 'faltanVideos', cantidad: 4, minimo: 5 });
  expect(g.body.equipos).toEqual([expect.objectContaining({ nombre: 'Argentina', seleccion: true, incluido: false, videos: 1 }), expect.objectContaining({ nombre: 'Morán', incluido: true, videos: 3 })]);
  expect((await tv()).canales.map((x) => x.nombre)).toEqual(['Liga']);
});

test('ocultarlo el Super Admin no lo revierte la organización, ni lo borra', async () => {
  for (let i = 0; i < 5; i++) await partidoConVideo(equipoMoran, rival);
  await tv();
  expect((await canal('get')).body.estado).toBe('visible');
  expect((await pedir('put', `/api/tv/canales/${moran}`, 'admin', { ocultoPorAdmin: true })).status).toBe(200);
  expect((await canal('put', '', { activo: true, ocultoPorAdmin: false })).body.estado).toBe('oculto');
  expect((await tv()).canales.map((c) => c.nombre)).toEqual(['Liga']);
  expect((await pedir('delete', `/api/tv/canales/${moran}`, 'admin')).status).toBe(409);
});

test('trae videos de cualquier cuenta de YouTube y no salen en la TV hasta que el canal se ve', async () => {
  const enCatalogo = await partidoConVideo(rival, rival);
  const ids = [enCatalogo.youtubeId, ...Array.from({ length: 5 }, yt)];
  global.fetch = jest.fn(async (url) => (String(url).includes('feeds/videos.xml')
    ? { ok: true, text: async () => ids.map((v) => `<entry><yt:videoId>${v}</yt:videoId><title>T ${v}</title></entry>`).join('') }
    : { ok: String(url).endsWith(CUENTA), status: 404, text: async () => '<meta property="og:title" content="Cuenta ajena">' }));
  await canal('get');
  const f = await canal('post', '/fuentes', { url: CUENTA });
  expect(f.body.canal.fuentesYoutube).toEqual([{ channelId: CUENTA, nombre: 'Cuenta ajena', vivos: false }]);
  expect(f.body.cantidad).toBe(0); // agregar la cuenta no mete nada

  const sumar = (vs) => canal('post', `/fuentes/${CUENTA}/videos`, { videos: vs.map((youtubeId) => ({ youtubeId, titulo: 'x' })) });
  expect((await sumar(ids.slice(0, 3))).body).toEqual({ sumados: 3, repetidos: 0 });
  expect((await sumar(ids.slice(0, 3))).body).toEqual({ sumados: 0, repetidos: 3 });
  expect(await Video.countDocuments({ youtubeId: enCatalogo.youtubeId })).toBe(1); // se reusa el del partido
  await Video.updateMany({}, { $set: { duracion: 600 } });
  expect((await tv()).items).toHaveLength(1); // los sueltos esperan a que se vea el canal
  const lista = (await canal('get', `/fuentes/${CUENTA}/videos`)).body.items;
  expect(lista.filter((v) => v.enCanal)).toHaveLength(3);

  await sumar(ids.slice(3));
  await Video.updateMany({}, { $set: { duracion: 600 } });
  const r = await tv();
  expect(r.items).toHaveLength(6);
  expect(r.canales.find((c) => c.slug === 'club-moran').ids).toHaveLength(6);

  // Sacar el del catálogo no lo borra; el propio sí.
  await canal('delete', `/videos/${enCatalogo._id}`);
  expect(await Video.exists({ _id: enCatalogo._id })).toBeTruthy();
  const propio = await Video.findOne({ canalOrg: moran });
  expect((await canal('delete', `/videos/${propio._id}`)).body.cantidad).toBe(4);
  expect(await Video.exists({ _id: propio._id })).toBeNull();
});

test('dos organizaciones con el mismo video: sale una sola vez en la TV y en los dos canales', async () => {
  const ids = Array.from({ length: 5 }, yt);
  await CanalTv.create([{ _id: moran, organizacion: moran, nombre: 'M', slug: 'm' }, { _id: liga, organizacion: liga, nombre: 'L', slug: 'l' }]);
  await Video.create([moran, liga].flatMap((canalOrg) => ids.map((youtubeId) => ({ youtubeId, canalOrg, duracion: 600 }))));
  const r = await tv();
  expect(r.items).toHaveLength(5);
  expect(r.canales.map((c) => c.ids.length)).toEqual([5, 5]);
  expect(r.canales[0].ids).toEqual(r.canales[1].ids);
});

test('permisos: sólo quien maneja los videos, y sin tocar partidos ajenos', async () => {
  expect((await canal('get', '', undefined, 'beto')).status).toBe(403);
  await canal('get');
  await canal('post', '/videos', { url: `https://youtu.be/${yt()}`, titulo: 'Clínica' });
  const v = await Video.findOne({ canalOrg: moran });
  expect((await pedir('patch', `/api/videos/${v._id}`, 'ana', { titulo: 'Clínica 2' })).body.titulo).toBe('Clínica 2');
  expect((await pedir('patch', `/api/videos/${v._id}`, 'beto', { titulo: 'no' })).status).toBe(403);
  const ajeno = await partidoConVideo(equipoMoran, rival);
  expect((await pedir('patch', `/api/videos/${v._id}`, 'ana', { partido: String(ajeno.partido) })).status).toBe(403);
  // Vinculado por el Super Admin pasa a ser un video común, y el canal lo conserva.
  expect((await pedir('patch', `/api/videos/${v._id}`, 'admin', { partido: String(ajeno.partido) })).status).toBe(200);
  expect((await Video.findById(v._id)).canalOrg).toBeNull();
  expect((await CanalTv.findById(moran)).videos.map(String)).toEqual([String(v._id)]);
});
