import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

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
const oid = () => new mongoose.Types.ObjectId();
const M = {};
let app, mongo, sugerirSede, quiros, teresita;
const pedir = (metodo, ruta, body, user = 'jefe:admin') => {
  const r = request(app)[metodo](`/sedes${ruta}`).set('Authorization', user);
  return body ? r.send(body) : r;
};
const sede = async (nombre, datos = {}) =>
  (await M.Sede.create({ nombre, creadoPor: 'jefe', ...datos }))._id;

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  M.Sede = await cargar('models/Sede/Sede.js');
  M.Partido = await cargar('models/Partido/Partido.js');
  M.Actividad = await cargar('models/Actividad/Actividad.js');
  M.Recurrente = await cargar('models/Actividad/ActividadRecurrente.js');
  M.Entrenamiento = await cargar('models/Equipo/Entrenamiento.js');
  M.Solicitud = await cargar('models/SolicitudEdicion.js');
  await cargar('models/Equipo/Equipo.js');
  await cargar('models/Organizacion.js');
  ({ sugerirSede } = await import('../../src/services/sedesService.js'));
  app = express();
  app.use(express.json());
  app.use('/sedes', await cargar('routes/Sede/sede.js'));
  await Promise.all(Object.values(M).map((m) => m.createCollection()));
}, 120000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  quiros = await sede('Quirós 2941 CABA', { direccion: 'Quirós 2941', canchas: ['A'], coordenadas: { lat: -34.5, lng: -58.4 } });
  teresita = await sede('Parroquia Santa Teresita', { direccion: 'Buenos Aires', canchas: ['B'] });
});

describe('unir sedes', () => {
  it('mueve todo a la que queda, completa lo que le falta y borra la repetida', async () => {
    const liga = oid();
    await M.Sede.updateOne({ _id: quiros }, { organizacion: liga, compartidaCon: [{ tipo: 'equipo', equipo: oid(), usos: ['local'] }] });
    await M.Partido.collection.insertMany([{ sede: quiros, marcadorLocal: 3 }, { sede: quiros }, { sede: teresita }]);
    await M.Actividad.collection.insertOne({ sede: quiros });
    await M.Recurrente.collection.insertOne({ sede: quiros });
    await M.Entrenamiento.collection.insertOne({ sede: quiros });
    await M.Solicitud.collection.insertOne({ tipo: 'sede-reclamar', entidad: quiros, estado: 'pendiente' });

    const r = await pedir('post', `/${quiros}/unir`, { destino: String(teresita) });
    expect(r.status).toBe(200);
    expect(r.body.movidos).toEqual({ partidos: 2, actividades: 1, recurrentes: 1, entrenamientos: 1 });
    expect(await M.Partido.countDocuments({ sede: teresita })).toBe(3);
    expect((await M.Partido.collection.findOne({ marcadorLocal: 3 })).marcadorLocal).toBe(3);
    expect(String((await M.Solicitud.findOne().lean()).entidad)).toBe(String(teresita));
    expect(await M.Sede.findById(quiros)).toBeNull();
    const queda = await M.Sede.findById(teresita).lean();
    expect(queda).toMatchObject({ nombre: 'Parroquia Santa Teresita', direccion: 'Buenos Aires', canchas: ['B', 'A'], coordenadas: { lat: -34.5, lng: -58.4 } });
    expect(String(queda.organizacion)).toBe(String(liga));
    expect(queda.compartidaCon).toHaveLength(1);
  });

  it('respeta el punto y el dueño de la que queda', async () => {
    const equipo = oid();
    await M.Sede.updateOne({ _id: teresita }, { equipo, coordenadas: { lat: 1, lng: 2 } });
    await M.Sede.updateOne({ _id: quiros }, { organizacion: oid(), compartidaCon: [{ tipo: 'equipo', equipo, usos: ['local'] }] });
    await pedir('post', `/${quiros}/unir`, { destino: String(teresita) });
    const queda = await M.Sede.findById(teresita).lean();
    expect(queda).toMatchObject({ coordenadas: { lat: 1, lng: 2 }, organizacion: null, compartidaCon: [] });
    expect(String(queda.equipo)).toBe(String(equipo));
  });

  it('si algo falla no mueve ni borra nada', async () => {
    await M.Partido.collection.insertOne({ sede: quiros });
    expect((await pedir('post', `/${quiros}/unir`, { destino: String(quiros) })).status).toBe(400);
    expect((await pedir('post', `/${quiros}/unir`, { destino: String(oid()) })).status).toBe(404);
    expect((await pedir('post', `/${quiros}/unir`, {})).status).toBe(400);
    const romper = jest.spyOn(M.Sede.prototype, 'save').mockRejectedValueOnce(new Error('corte'));
    expect((await pedir('post', `/${quiros}/unir`, { destino: String(teresita) })).status).toBe(500);
    romper.mockRestore();
    expect(await M.Partido.countDocuments({ sede: quiros })).toBe(1);
    expect(await M.Sede.countDocuments()).toBe(2);
  });
});

describe('contar y eliminar', () => {
  it('cuenta el uso y no deja eliminar una sede usada', async () => {
    await M.Partido.collection.insertMany([{ sede: teresita }, { sede: teresita }, { sede: null }]);
    expect((await pedir('get', '/uso')).body).toEqual({ [teresita]: { partidos: 2, actividades: 0, recurrentes: 0, entrenamientos: 0 } });
    expect((await pedir('delete', `/${teresita}`)).status).toBe(409);
    expect((await pedir('delete', `/${quiros}`)).status).toBe(200);
    expect(await M.Sede.countDocuments()).toBe(1);
  });
});

describe('partidos con la sede escrita', () => {
  it('agrupa, sugiere y vincula sólo los que no tienen sede', async () => {
    await M.Partido.collection.insertMany([
      { ubicacion: 'Quirós 2941, CABA', fecha: new Date('2024-05-01') },
      { ubicacion: 'Quirós 2941, CABA', fecha: new Date('2024-06-01'), sede: null },
      { ubicacion: 'Quirós 2941, CABA', sede: teresita },
      { ubicacion: 'Graz, Austria' },
      { ubicacion: '' },
    ]);
    const { body } = await pedir('get', '/textos-sin-vincular');
    expect(body.map(({ texto, partidos, sugerida }) => ({ texto, partidos, sugerida }))).toEqual([
      { texto: 'Quirós 2941, CABA', partidos: 2, sugerida: String(quiros) },
      { texto: 'Graz, Austria', partidos: 1, sugerida: null },
    ]);
    const r = await pedir('post', `/${quiros}/vincular-texto`, { texto: 'Quirós 2941, CABA' });
    expect(r.body).toEqual({ partidos: 2 });
    expect(await M.Partido.countDocuments({ sede: quiros, ubicacion: 'Quirós 2941, CABA' })).toBe(2);
    expect(await M.Partido.countDocuments({ sede: teresita })).toBe(1);
    expect((await pedir('post', `/${quiros}/vincular-texto`, { texto: { $ne: null } })).status).toBe(400);
  });

  it('sugiere sólo cuando es claro', () => {
    const s = (nombre, direccion = '') => ({ _id: nombre, nombre, direccion });
    const sedes = [
      s('CEDEM N°1'), s('CEDEM N°2'), s('Polideportivo N°1 San Fernando'), s('Polideportivo N°8 San Fernando'),
      s('ISEF N°1 - Dr. Enrique Romero Brest'), s('Polideportivo Municipal Don Orione'), s('Parroquia Santa Teresita', 'Quirós 2941'),
    ];
    expect(sugerirSede('Cedem 1', sedes)).toBe('CEDEM N°1');
    expect(sugerirSede('CEDEM N° 2', sedes)).toBe('CEDEM N°2');
    expect(sugerirSede('Polideportivo N°8 San Fernando', sedes)).toBe('Polideportivo N°8 San Fernando');
    expect(sugerirSede('Romero Brest', sedes)).toBe('ISEF N°1 - Dr. Enrique Romero Brest');
    expect(sugerirSede('Polideportivo Don Orione', sedes)).toBe('Polideportivo Municipal Don Orione');
    expect(sugerirSede('Quirós 2941, CABA', sedes)).toBe('Parroquia Santa Teresita');
    expect(sugerirSede('San Fernando', sedes)).toBeNull();
    expect(sugerirSede('Club Social', sedes)).toBeNull();
    expect(sugerirSede('Graz, Austria', sedes)).toBeNull();
  });
});

it('es sólo para el admin de Overtime', async () => {
  for (const [m, ruta] of [['get', '/uso'], ['get', '/textos-sin-vincular'], ['post', `/${quiros}/unir`], ['post', `/${quiros}/vincular-texto`]]) {
    expect((await pedir(m, ruta, m === 'post' ? { destino: String(teresita), texto: 'x' } : undefined, 'ana')).status).toBe(403);
  }
  expect(await M.Sede.countDocuments()).toBe(2);
});
