import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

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
const M = {};
let app, mongo, org, otra, sede;
const id = (d) => String(d._id);
const pedir = (metodo, ruta, user, body) => {
  const r = request(app)[metodo](ruta);
  if (user) r.set('Authorization', user);
  return body ? r.send(body) : r;
};
const nombres = (r) => r.body.map((a) => a.nombre).sort();

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  M.Org = await cargar('models/Organizacion.js');
  M.Miembro = await cargar('models/Organizacion/MiembroOrganizacion.js');
  M.unica = await cargar('models/Actividad/Actividad.js');
  M.semanal = await cargar('models/Actividad/ActividadRecurrente.js');
  M.Sede = await cargar('models/Sede/Sede.js');
  app = express();
  app.use(express.json());
  app.use('/actividades', await cargar('routes/Actividad/actividad.js'));
  app.use('/actividades-recurrentes', await cargar('routes/Actividad/actividadRecurrente.js'));
}, 60000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
  org = await M.Org.create({ nombre: 'Club', creadoPor: 'jefe' });
  otra = await M.Org.create({ nombre: 'Otra', creadoPor: 'ajeno' });
  sede = await M.Sede.create({ nombre: 'Cancha', creadoPor: 'x' });
  await M.Miembro.create([
    { organizacion: org._id, usuarioId: 'coord', rol: 'coordinador', estado: 'activo', creadoPor: 'jefe' },
    { organizacion: org._id, usuarioId: 'arbitro', rol: 'arbitro', estado: 'activo', creadoPor: 'jefe' },
  ]);
});

const casos = [
  ['unica', '/actividades', { fechaInicio: '2027-03-06T20:00:00.000Z', fechaFin: '2027-03-06T23:00:00.000Z' }],
  ['semanal', '/actividades-recurrentes', { diaSemana: 'viernes', horaInicio: '23:00', horaFin: '00:30' }],
];

describe.each(casos)('actividad %s', (que, ruta, cuando) => {
  const datos = (extra = {}) => ({ nombre: 'Recreativo', tipo: 'recreativo', organizacion: id(org), ...cuando, ...extra });
  const crear = async (extra, user = 'jefe') => (await pedir('post', ruta, user, datos(extra))).body;

  it('la carga quien maneja la organización, y nadie más', async () => {
    for (const u of ['jefe', 'coord', 'root:admin']) expect((await pedir('post', ruta, u, datos())).status).toBe(201);
    for (const u of ['arbitro', 'ajeno', 'cualquiera']) expect((await pedir('post', ruta, u, datos())).status).toBe(403);
    expect((await pedir('post', ruta, null, datos())).status).toBe(401);
    expect((await pedir('post', ruta, 'jefe', datos({ organizacion: undefined }))).status).toBe(403);
    expect((await pedir('post', ruta, 'root:admin', datos({ organizacion: null }))).status).toBe(201);
  });

  it('no acepta campos internos ni la pasa a otra organización', async () => {
    const sucia = { creadoPor: 'ajeno', administradores: ['ajeno'], equipo: id(otra), jugadores: [{ jugador: id(otra) }], hasta: '2020-01-01' };
    const a = await crear(sucia);
    expect(await M[que].findById(a._id).lean()).toMatchObject({ creadoPor: 'jefe', administradores: ['jefe'] });
    expect((await pedir('put', `${ruta}/${a._id}`, 'coord', { ...sucia, nombre: 'Nuevo', organizacion: id(otra) })).status).toBe(200);
    const g = await M[que].findById(a._id).lean();
    expect(g).toMatchObject({ nombre: 'Nuevo', creadoPor: 'jefe', administradores: ['jefe'], organizacion: org._id });
    expect([g.equipo ?? null, g.hasta ?? null, g.jugadores?.length ?? 0]).toEqual([null, null, 0]);
    await pedir('put', `${ruta}/${a._id}`, 'root:admin', { organizacion: id(otra) });
    expect(id({ _id: (await M[que].findById(a._id)).organizacion })).toBe(id(otra));
    // Ya es de la otra: haberla creado no alcanza.
    expect((await pedir('put', `${ruta}/${a._id}`, 'jefe', { nombre: 'Mía' })).status).toBe(403);
  });

  it('valida los datos y dice qué está mal', async () => {
    const mal = [
      { nombre: '  ' }, { nombre: { $gt: '' } }, { nombre: 'x'.repeat(101) }, { tipo: 'entrenamiento' }, { abiertoA: 'nadie' },
      { sede: 'x' }, { sede: id(otra) }, { visibilidadPublica: 'no' },
      ...(que === 'unica'
        ? [{ fechaFin: cuando.fechaInicio }, { fechaInicio: 'ayer' }]
        : [{ diaSemana: 'feriado' }, { horaInicio: '25:00' }, { horaFin: '23:00' }]),
    ];
    for (const m of mal) {
      const r = await pedir('post', ruta, 'jefe', datos(m));
      expect([m, r.status]).toEqual([m, 400]);
      expect(r.body.error).toMatch(/[a-z]/);
    }
    const a = await crear({ sede: id(sede) });
    expect(a.sede).toBe(id(sede));
    expect((await pedir('put', `${ruta}/${a._id}`, 'jefe', { nombre: '' })).status).toBe(400);
    expect((await pedir('put', `${ruta}/${a._id}`, 'jefe', { sede: null, ubicacion: 'Plaza' })).body).toMatchObject({ sede: null, ubicacion: 'Plaza' });
  });

  it('las ocultas las ve toda la organización, y nadie de afuera', async () => {
    await crear({ nombre: 'Pública' });
    await crear({ nombre: 'Oculta', visibilidadPublica: false });
    await M[que].create({ nombre: 'Ajena', tipo: 'evento', organizacion: otra._id, creadoPor: 'ajeno', ...cuando });
    const lista = async (u) => nombres(await pedir('get', `${ruta}?organizacion=${id(org)}`, u));
    expect(await lista('coord')).toEqual(['Oculta', 'Pública']);
    expect(await lista('ajeno')).toEqual(['Pública']);
    expect(await lista('arbitro')).toEqual(['Pública']);
    // Sin decir la organización, sólo lo público.
    expect(nombres(await pedir('get', ruta, 'coord'))).toEqual(['Ajena', 'Pública']);
  });

  it('la elimina sólo la organización', async () => {
    const a = await crear();
    expect((await pedir('delete', `${ruta}/${a._id}`, 'ajeno')).status).toBe(403);
    expect((await pedir('delete', `${ruta}/${a._id}`, 'coord')).status).toBe(200);
    expect((await pedir('delete', `${ruta}/${a._id}`, 'coord')).status).toBe(404);
  });
});

it('no toca los horarios de un equipo aunque digan ser de la organización', async () => {
  const r = await M.semanal.create({ nombre: 'Entreno', tipo: 'entrenamiento', organizacion: org._id, equipo: otra._id, diaSemana: 'lunes', horaInicio: '20:00', horaFin: '22:00', creadoPor: 'dt' });
  for (const u of ['jefe', 'root:admin']) {
    expect((await pedir('put', `/actividades-recurrentes/${r._id}`, u, { nombre: 'X' })).status).toBe(404);
    expect((await pedir('delete', `/actividades-recurrentes/${r._id}`, u)).status).toBe(404);
  }
  expect((await pedir('get', `/actividades-recurrentes?organizacion=${id(org)}`, 'jefe')).body).toEqual([]);
});

it('una que ya tiene partidos no la borra la organización', async () => {
  const a = (await pedir('post', '/actividades', 'jefe', { nombre: 'Jornada', tipo: 'jornada', organizacion: id(org), ...casos[0][2] })).body;
  await mongoose.connection.collection('partidos').insertOne({ actividad: new mongoose.Types.ObjectId(a._id) });
  const r = await pedir('delete', `/actividades/${a._id}`, 'jefe');
  expect([r.status, r.body.error]).toEqual([409, expect.stringMatching(/partidos/)]);
  expect((await pedir('delete', `/actividades/${a._id}`, 'root:admin')).status).toBe(200);
});
