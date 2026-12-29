import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { signAccessToken } from '../../src/utils/jwt.js';

// Sin mocks de auth a propósito: lo que se prueba es qué recibe cada quien con su token real.
const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const EMAIL = /[\w.+-]+@[\w-]+\.\w+/;
const M = {};
const id = {};
let app, mongo;

const PERSONAS = { dueña: 'lector', admin2: 'lector', secre: 'lector', dt: 'lector', jugadora: 'lector', ajena: 'lector', super: 'admin' };
const ver = (ruta, quien) => {
  const r = request(app).get(ruta);
  return quien ? r.set('Authorization', `Bearer ${signAccessToken({ _id: quien, rol: PERSONAS[quien], email: 'x' })}`) : r;
};
const nuevo = async (modelo, datos) => String((await M[modelo].collection.insertOne(datos)).insertedId);

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  const rutas = {
    Usuario: 'Usuario', Org: 'Organizacion', MiembroOrg: 'Organizacion/MiembroOrganizacion', Competencia: 'Competencia/Competencia',
    Temporada: 'Competencia/Temporada', Equipo: 'Equipo/Equipo', MiembroEq: 'Equipo/MiembroEquipo', Jugador: 'Jugador/Jugador',
    PT: 'Equipo/ParticipacionTemporada', JP: 'Jugador/JugadorPartido', Stat: 'Jugador/EstadisticasJugadorPartido',
    StatManual: 'Jugador/EstadisticasJugadorPartidoManual', Solicitud: 'SolicitudEdicion',
  };
  for (const [k, v] of Object.entries(rutas)) M[k] = await cargar(`models/${v}.js`);
  app = express();
  app.use('/competencias', await cargar('routes/Competencias/competencias.js'));
  app.use('/organizaciones', await cargar('routes/organizaciones.js'));
  app.use('/equipos', await cargar('routes/Equipos/equipos.js'));
  app.use('/jugadores', await cargar('routes/Jugadores/jugadores.js'));
  app.use('/participaciones', await cargar('routes/Equipos/participacionTemporada.js'));
  app.use('/jugador-partido', await cargar('routes/Jugadores/jugadorPartido.js'));
  app.use('/stats', await cargar('routes/Jugadores/estadisticasJugadorPartido.js'));
  app.use('/stats-manual', await cargar('routes/Jugadores/estadisticasJugadorPartidoManual.js'));
  app.use('/usuarios', await cargar('routes/usuarios.js'));
  app.use('/solicitudes', await cargar('routes/solicitudEdicion.js'));

  await M.Usuario.create(Object.entries(PERSONAS).map(([_id, rol]) => ({ _id, rol, nombre: `Nombre ${_id}`, email: `${_id === 'dueña' ? 'duenia' : _id}@prueba.com` })));
  const oid = (s) => new mongoose.Types.ObjectId(s);
  const base = { creadoPor: 'dueña', administradores: ['admin2'] };
  id.org = await nuevo('Org', { nombre: 'Org', ...base });
  await nuevo('MiembroOrg', { organizacion: oid(id.org), usuarioId: 'secre', rol: 'secretario', estado: 'activo', creadoPor: 'dueña' });
  id.comp = await nuevo('Competencia', { nombre: 'Liga', organizacion: oid(id.org), ...base });
  id.equipo = await nuevo('Equipo', { nombre: 'Equipo', ...base });
  await nuevo('MiembroEq', { equipo: oid(id.equipo), usuarioId: 'dt', rol: 'entrenador', estado: 'activo', creadoPor: 'dueña' });
  await nuevo('MiembroEq', { equipo: oid(id.equipo), usuarioId: 'jugadora', rol: 'jugador', estado: 'activo', creadoPor: 'dueña' });
  id.jugador = await nuevo('Jugador', { nombre: 'Jugadora', userId: 'jugadora', fechaNacimiento: new Date('2010-05-04'), ...base });
  const temporada = await nuevo('Temporada', { nombre: '2027', competencia: oid(id.comp), creadoPor: 'dueña' });
  id.pt = await nuevo('PT', { equipo: oid(id.equipo), temporada: oid(temporada), creadoPor: 'dueña' });
  id.partido = String(new mongoose.Types.ObjectId());
  // Así quedaron 98 registros reales: el email en lugar del id.
  const jp = await nuevo('JP', { jugador: oid(id.jugador), equipo: oid(id.equipo), partido: oid(id.partido), creadoPor: 'vieja@prueba.com' });
  await nuevo('Stat', { jugadorPartido: oid(jp), estadoPublicacion: 'publica', creadoPor: 'dueña' });
  await nuevo('StatManual', { jugadorPartido: oid(jp), estadoPublicacion: 'publica', creadoPor: 'dueña' });
  id.pedido = await nuevo('Solicitud', {
    tipo: 'usuario-crear-organizacion', estado: 'pendiente', creadoPor: 'dueña', createdAt: new Date(),
    datosPropuestos: { nombre: 'Nueva', contacto: { email: 'contacto@prueba.com', whatsapp: '1122334455' } },
  });
  id.reclamo = await nuevo('Solicitud', {
    tipo: 'usuario-solicitar-admin-jugador', estado: 'pendiente', creadoPor: 'dt', entidad: oid(id.jugador), createdAt: new Date(),
    datosPropuestos: { jugadorId: id.jugador, motivo: 'soy yo' },
  });
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

const RUTAS = {
  'competencia · detalle': { ruta: () => `/competencias/${id.comp}/detalle`, ven: ['dueña', 'admin2', 'secre', 'super'] },
  'competencia · administradores': { ruta: () => `/competencias/${id.comp}/administradores`, ven: ['dueña', 'admin2', 'secre', 'super'] },
  'organización · administradores': { ruta: () => `/organizaciones/${id.org}/administradores`, ven: ['dueña', 'admin2', 'secre', 'super'] },
  'equipo': { ruta: () => `/equipos/${id.equipo}`, ven: ['dueña', 'admin2', 'dt', 'super'] },
  'equipo · administradores': { ruta: () => `/equipos/${id.equipo}/administradores`, ven: ['dueña', 'admin2', 'dt', 'super'] },
  'jugador': { ruta: () => `/jugadores/${id.jugador}`, ven: ['dueña', 'admin2', 'jugadora', 'super'] },
  'jugador · administradores': { ruta: () => `/jugadores/${id.jugador}/administradores`, ven: ['dueña', 'admin2', 'jugadora', 'super'] },
};
const adminsDe = (body) => (Array.isArray(body) ? body : body.administradores);

describe.each(Object.entries(RUTAS))('%s', (_nombre, { ruta, ven }) => {
  it.each([null, ...Object.keys(PERSONAS)])('como %s', async (quien) => {
    const res = await ver(ruta(), quien);
    expect(res.status).toBe(200);
    const [admin, ...resto] = adminsDe(res.body);
    expect(resto).toHaveLength(0);
    // La forma no cambia: siempre vienen el id y el nombre.
    expect(admin).toEqual({ _id: 'admin2', nombre: 'Nombre admin2', ...(ven.includes(quien) ? { email: 'admin2@prueba.com' } : {}) });
    if (!ven.includes(quien)) expect(res.text).not.toMatch(EMAIL);
  });
});

it('un token inválido se trata como anónimo', async () => {
  const res = await request(app).get(`/equipos/${id.equipo}`).set('Authorization', 'Bearer roto');
  expect(res.status).toBe(200);
  expect(res.text).not.toMatch(EMAIL);
});

it('el detalle dice esAdmin a quien administra la competencia y a nadie más', async () => {
  const es = async (quien) => (await ver(`/competencias/${id.comp}/detalle`, quien)).body.esAdmin;
  expect([await es(null), await es('ajena'), await es('admin2'), await es('dueña'), await es('super')]).toEqual([false, false, true, true, true]);
});

it.each([
  ['participaciones', () => '/participaciones', null],
  ['una participación', () => `/participaciones/${id.pt}`, 'ajena'],
  ['convocados', () => '/jugador-partido', null],
  ['estadísticas', () => '/stats', 'ajena'],
  ['estadísticas manuales', () => '/stats-manual', 'ajena'],
  ['resumen de estadísticas', () => `/stats/resumen-partido/${id.partido}`, 'ajena'],
  ['resumen de estadísticas manuales', () => `/stats-manual/resumen-partido/${id.partido}`, 'ajena'],
])('%s: nunca trae emails', async (_n, ruta, quien) => {
  const res = await ver(ruta(), quien);
  expect(res.status).toBe(200);
  expect([res.body].flat().length).toBeGreaterThan(0);
  expect(res.text).toContain('nombre');
  expect(res.text).not.toMatch(EMAIL);
});

it('el email y el rol de una cuenta los ven esa persona y el Super Admin', async () => {
  expect((await ver('/usuarios/dt', 'ajena')).body).toEqual({ id: 'dt', nombre: 'Nombre dt' });
  const completo = { id: 'dt', nombre: 'Nombre dt', email: 'dt@prueba.com', rol: 'lector' };
  expect((await ver('/usuarios/dt', 'dt')).body).toEqual(completo);
  expect((await ver('/usuarios/dt', 'super')).body).toEqual(completo);
});

describe('fecha de nacimiento', () => {
  it.each([null, 'ajena', 'dueña', 'super'])('no sale en la lista ni en la ficha, como %s', async (quien) => {
    for (const ruta of ['/jugadores', `/jugadores/${id.jugador}`]) {
      const res = await ver(ruta, quien);
      expect(res.status).toBe(200);
      expect(res.text).toContain('Jugadora');
      expect(res.text).not.toContain('fechaNacimiento');
      expect(res.text).not.toContain('2010-05-04');
    }
  });
  it('tampoco al popular, ni rompe las selecciones de campos', async () => {
    const jp = await M.JP.findOne().populate('jugador').lean();
    expect(jp.jugador.nombre).toBe('Jugadora');
    expect(jp.jugador).not.toHaveProperty('fechaNacimiento');
    expect(Object.keys(await M.Jugador.findById(id.jugador).select('nombre').lean()).sort()).toEqual(['_id', 'nombre']);
    expect(await M.Jugador.findById(id.jugador).select('-nombre').lean()).not.toHaveProperty('fechaNacimiento');
  });
  it('editar la ficha no borra el dato guardado', async () => {
    const ficha = await M.Jugador.findById(id.jugador);
    expect(JSON.stringify(ficha)).not.toContain('fechaNacimiento');
    ficha.alias = 'Jota';
    await ficha.save();
    expect(await M.Jugador.collection.findOne({ _id: ficha._id })).toMatchObject({ alias: 'Jota', fechaNacimiento: new Date('2010-05-04') });
  });
});

describe('solicitudes', () => {
  it('la lista no muestra los datos de contacto de otra persona', async () => {
    const res = await ver('/solicitudes', 'ajena');
    expect(res.status).toBe(200);
    expect(res.text).toContain(id.pedido);
    expect(res.text).not.toContain(id.reclamo);
    expect(res.text).not.toMatch(EMAIL);
    expect(res.text).not.toContain('1122334455');
  });
  it('quien la mandó y el Super Admin la ven completa', async () => {
    for (const quien of ['dueña', 'super']) {
      expect((await ver('/solicitudes', quien)).text).toContain('1122334455');
      expect((await ver(`/solicitudes/${id.pedido}`, quien)).text).toContain('contacto@prueba.com');
    }
  });
  it('una sola: sin contacto para ajenos, y el reclamo sólo para las partes', async () => {
    const res = await ver(`/solicitudes/${id.pedido}`, 'ajena');
    expect(res.status).toBe(200);
    expect(res.body.datosPropuestos).toEqual({ nombre: 'Nueva' });
    expect((await ver(`/solicitudes/${id.reclamo}`, 'ajena')).status).toBe(404);
    expect((await ver(`/solicitudes/${id.reclamo}`, 'dt')).status).toBe(200);
    expect((await ver(`/solicitudes/${id.reclamo}`, 'admin2')).status).toBe(200);
  });
});
