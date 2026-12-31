import { afterAll, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, _res, next) => { req.user = { uid: req.headers['x-uid'], rol: 'usuario' }; next(); },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
let mongo, app, Equipo, Solicitud, olvidarAprobadores;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  Equipo = await cargar('models/Equipo/Equipo.js');
  Solicitud = await cargar('models/SolicitudEdicion.js');
  ({ olvidarAprobadores } = await import('../../src/services/bandejaSolicitudes.js'));
  app = express();
  app.use('/sol', await cargar('routes/solicitudEdicion.js'));
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

const pedir = async (uid, query) => (await request(app).get('/sol').query(query).set('x-uid', uid)).body;
const dia = (n) => new Date(Date.UTC(2027, 0, 1, 0, n));

beforeEach(async () => {
  olvidarAprobadores();
  await Promise.all([Equipo.deleteMany({}), Solicitud.deleteMany({})]);
  const [mio, ajeno] = await Equipo.create([{ nombre: 'Mio', creadoPor: 'dt' }, { nombre: 'Ajeno', creadoPor: 'otro' }], { ordered: true });
  const fila = (equipo, n, estado = 'pendiente', creadoPor = 'x') => ({ tipo: 'usuario-solicitar-admin-equipo', entidad: equipo._id, datosPropuestos: {}, creadoPor, estado, createdAt: dia(n), updatedAt: dia(n) });
  await Solicitud.insertMany([
    // Las de mi equipo son las más viejas: quedan detrás de 40 ajenas.
    ...Array.from({ length: 12 }, (_, i) => fila(mio, i)),
    fila(mio, 20, 'aceptado'),
    fila(ajeno, 21, 'pendiente', 'dt'),
    ...Array.from({ length: 40 }, (_, i) => fila(ajeno, 100 + i)),
  ]);
});

it('lo propio aparece aunque haya muchas solicitudes ajenas más nuevas', async () => {
  const r = await pedir('dt', { scope: 'aprobables', estado: 'pendiente' });
  expect([r.solicitudes.length, r.total, r.totalPages]).toEqual([10, 12, 2]);
  expect(r.solicitudes.every((s) => s.permiso.puedeAprobar)).toBe(true);
  const segunda = await pedir('dt', { scope: 'aprobables', estado: 'pendiente', page: 2 });
  expect(segunda.solicitudes).toHaveLength(2);
  const todas = [...r.solicitudes, ...segunda.solicitudes];
  expect(new Set(todas.map((s) => s._id)).size).toBe(12);
  expect(todas.map((s) => s.createdAt)).toEqual([...todas.map((s) => s.createdAt)].sort().reverse());
});

it('suma lo resuelto y lo que la persona creó, y nada de los demás', async () => {
  expect((await pedir('dt', { scope: 'aprobables' })).total).toBe(13);
  const relacionadas = await pedir('dt', { scope: 'related', estado: 'pendiente', limit: 100 });
  expect(relacionadas.total).toBe(13);
  // La que creó en un equipo ajeno la ve, pero no la aprueba.
  expect(relacionadas.solicitudes.filter((s) => !s.permiso.puedeAprobar)).toHaveLength(1);
  expect((await pedir('otro', { scope: 'aprobables', limit: 100 })).total).toBe(41);
  expect((await pedir('nadie', { scope: 'related' })).total).toBe(0);
});
