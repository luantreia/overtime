import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

// "jefe" es el Super Admin; el resto, cuentas comunes.
const rolDe = (uid) => (uid === 'jefe' ? 'admin' : 'lector');
jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, res, next) => {
    const uid = req.headers.authorization;
    if (!uid) return res.status(401).json({});
    req.user = { uid, id: uid, rol: rolDe(uid) };
    return next();
  },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));
const privacidad = await import('../../src/services/privacidadEmails.js');
jest.unstable_mockModule('../../src/services/privacidadEmails.js', () => ({
  ...privacidad,
  usuarioOpcional: async (req) => (req.headers.authorization ? { uid: req.headers.authorization, rol: rolDe(req.headers.authorization) } : null),
}));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const M = {};
const id = (d) => String(d?._id ?? d);
let app, mongo, base, osos;

const pedir = (metodo, ruta, quien, body) => {
  const r = request(app)[metodo](ruta);
  if (quien) r.set('Authorization', quien);
  return body ? r.send(body) : r;
};
const crear = (nombre, quien = 'nora') => pedir('post', '/organizaciones', quien, { nombre });
const afiliar = async (organizacion, afiliada) => M.Afiliacion.create({
  organizacion, afiliada, clave: `${id(organizacion)}:${id(afiliada)}`, estado: 'activa', vigente: true, iniciadaPor: 'afiliado', pedidaPor: 'x', vence: new Date(),
});
const estado = async (org) => (await pedir('get', `/organizaciones/${id(org)}`)).body;
const listada = async (org, quien) => (await pedir('get', '/organizaciones', quien)).body.some((o) => o._id === id(org));

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  const rutas = {
    Org: 'Organizacion', Afiliacion: 'Organizacion/Afiliacion', Reporte: 'Organizacion/ReporteOrganizacion', Usuario: 'Usuario', Aviso: 'Notificacion',
    Competencia: 'Competencia/Competencia', Temporada: 'Competencia/Temporada', Fase: 'Competencia/Fase', Equipo: 'Equipo/Equipo',
    PT: 'Equipo/ParticipacionTemporada', PF: 'Equipo/ParticipacionFase', EC: 'Equipo/EquipoCompetencia', EP: 'Equipo/EquipoPartido', Partido: 'Partido/Partido', Solicitud: 'SolicitudEdicion',
  };
  for (const [k, v] of Object.entries(rutas)) M[k] = await cargar(`models/${v}.js`);
  app = express();
  app.use(express.json());
  app.use('/organizaciones', await cargar('routes/organizaciones.js'));
  app.use('/competencias', await cargar('routes/Competencias/competencias.js'));
  app.use('/participaciones', await cargar('routes/Equipos/participacionTemporada.js'));
  app.use('/partidos', await cargar('routes/partidos.js'));
  app.use('/equipo-partido', await cargar('routes/Equipos/equipoPartido.js'));
  app.use('/solicitudes', await cargar('routes/solicitudEdicion.js'));
  await Promise.all(Object.values(M).map((m) => m.syncIndexes()));
  jest.spyOn(console, 'log').mockImplementation(() => {});
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

beforeEach(async () => {
  await new Promise((ok) => { setTimeout(ok, 150); });
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  await M.Usuario.insertMany(['nora', 'ana', 'beto', 'caro', 'dt', 'jefe'].map((u) => ({ _id: u, nombre: u, email: `${u}@x.test`, password: 'x', emailVerificado: true })));
  await M.Usuario.create({ _id: 'sinmail', nombre: 's', email: 's@x.test', password: 'x' });
  base = await M.Org.create({ nombre: 'Dodgeball Argentina', creadoPor: 'arg', administradores: ['arg'] });
  osos = await M.Equipo.create({ nombre: 'Osos', creadoPor: 'dt', administradores: ['dt'] });
});

describe('alta sin aprobación', () => {
  it('se crea en el momento como nueva; quien la crea la administra y no elige sus marcas', async () => {
    const { status, body } = await pedir('post', '/organizaciones', 'nora', { nombre: '  Club   Sur ', verificada: true, nueva: false });
    expect(status).toBe(201);
    expect(body).toMatchObject({ nombre: 'Club Sur', nueva: true, verificada: false, administradores: ['nora'] });
    expect((await pedir('get', '/organizaciones/admin', 'nora')).body).toMatchObject([{ nombre: 'Club Sur', nueva: true, esAdmin: true }]);
    await pedir('put', `/organizaciones/${body._id}`, 'nora', { nombre: 'Club Sur', nueva: false });
    expect(await estado(body)).toMatchObject({ nueva: true });
  });

  it('pide email confirmado, un nombre que nadie use y como mucho dos sin avalar', async () => {
    expect((await crear('Club Sur', 'sinmail')).body).toMatchObject({ codigo: 'email_sin_verificar' });
    const repetida = await crear('dodgeball  ARGÉNTINA!');
    expect(repetida.status).toBe(409);
    expect(repetida.body.message).toContain('Dodgeball Argentina');
    expect((await crear('..')).status).toBe(400);
    expect((await crear({ $ne: 1 })).status).toBe(400);
    const { body: sur } = await crear('Club Sur');
    expect((await pedir('put', `/organizaciones/${sur._id}`, 'nora', { nombre: 'Dodgeball Argentina' })).status).toBe(409);
    expect((await crear('Club Norte')).status).toBe(201);
    expect((await crear('Club Oeste')).status).toBe(409);
    await afiliar(base, sur._id);
    expect((await crear('Club Oeste')).status).toBe(201);
  });

  it('las que ya estaban y las que crea el Super Admin no son nuevas; el pedido viejo ya no se acepta', async () => {
    expect(await estado(base)).toMatchObject({ nueva: false, oculta: false });
    expect((await crear('Federación', 'jefe')).body.nueva).toBe(false);
    expect((await pedir('post', '/solicitudes', 'nora', { tipo: 'usuario-crear-organizacion', datosPropuestos: { nombre: 'X' } })).status).toBe(409);
  });
});

describe('aval', () => {
  it('baja por la cadena desde una reconocida y se pierde si se corta; dos nuevas no se avalan entre ellas', async () => {
    const { body: a } = await crear('Club Uno');
    const { body: b } = await crear('Club Dos');
    const entreEllas = await afiliar(a._id, b._id);
    expect([(await estado(a)).nueva, (await estado(b)).nueva]).toEqual([true, true]);
    const aval = await afiliar(base, a._id);
    expect([(await estado(a)).nueva, (await estado(b)).nueva]).toEqual([false, false]);
    await M.Afiliacion.updateOne({ _id: aval._id }, { estado: 'cortada' });
    expect([(await estado(a)).nueva, (await estado(b)).nueva]).toEqual([true, true]);
    await M.Afiliacion.updateOne({ _id: aval._id }, { estado: 'activa' });
    await M.Org.updateOne({ _id: base._id }, { activa: false });
    expect((await estado(a)).nueva).toBe(true);
    expect(entreEllas.estado).toBe('activa');
    expect((await estado(a)).verificada).toBe(false);
  });
});

describe('reportes', () => {
  it('con tres cuentas distintas sale de los listados, y vuelve cuando la avalan', async () => {
    const { body: org } = await crear('Trucha');
    await M.Competencia.create({ nombre: 'Copa', organizacion: org._id, modalidad: 'Foam', categoria: 'Mixto', fechaInicio: new Date(), creadoPor: 'nora' });
    const reportar = (quien, motivo = 'no-existe') => pedir('post', `/organizaciones/${org._id}/reportes`, quien, { motivo });
    const copas = async (q = '') => (await pedir('get', `/competencias${q}`)).body;

    expect((await reportar('nora')).status).toBe(400);
    expect((await reportar('sinmail')).status).toBe(403);
    expect((await reportar('ana', 'porque sí')).status).toBe(400);
    for (const quien of ['ana', 'ana', 'ana', 'beto']) expect((await reportar(quien)).status).toBe(204);
    expect(await listada(org)).toBe(true);
    expect((await copas())[0].organizacion).toMatchObject({ nueva: true });

    await reportar('caro');
    expect(await listada(org)).toBe(false);
    expect(await copas()).toEqual([]);
    expect(await copas(`?organizacion=${org._id}`)).toHaveLength(1);
    expect(await estado(org)).toMatchObject({ oculta: true });
    const paraJefe = (await pedir('get', '/organizaciones', 'jefe')).body.find((o) => o._id === org._id);
    expect(paraJefe).toMatchObject({ oculta: true, reportes: { total: 3, motivos: ['no-existe'] } });
    expect(JSON.stringify((await pedir('get', '/organizaciones', 'nora')).body)).not.toContain('"reportes"');
    for (let i = 0; i < 50 && !(await M.Aviso.countDocuments({ usuario: 'nora' })); i += 1) await new Promise((ok) => { setTimeout(ok, 30); });
    expect(await M.Aviso.findOne({ usuario: 'nora' }).lean()).toMatchObject({ tipo: 'organizacion-oculta' });

    await afiliar(base, org._id);
    expect(await listada(org)).toBe(true);
    expect((await copas())[0].organizacion.nueva).toBeUndefined();
    expect((await reportar('dt')).status).toBe(409);
  });

  it('el Super Admin la puede reconocer a mano', async () => {
    const { body: org } = await crear('Club Sur');
    await pedir('put', `/organizaciones/${org._id}`, 'jefe', { nombre: 'Club Sur', nueva: false });
    expect(await estado(org)).toMatchObject({ nueva: false });
  });
});

describe('en una nueva sólo juegan equipos que aceptaron', () => {
  let org, comp, temporada, otros;
  const sumar = (quien = 'nora') => pedir('post', '/participaciones', quien, { equipo: id(osos), temporada: id(temporada) });
  const jugar = () => pedir('post', '/partidos', 'nora', {
    competencia: id(comp), temporada: id(temporada), modalidad: 'Foam', categoria: 'Mixto', fecha: new Date(), estado: 'finalizado',
    marcadorLocal: 9, marcadorVisitante: 0, equipoLocal: id(otros), equipoVisitante: id(osos),
  });
  beforeEach(async () => {
    ({ body: org } = await crear('Club Sur'));
    otros = await M.Equipo.create({ nombre: 'Propio', creadoPor: 'nora', administradores: ['nora'] });
    comp = await M.Competencia.create({ nombre: 'Copa', organizacion: org._id, modalidad: 'Foam', categoria: 'Mixto', fechaInicio: new Date(), creadoPor: 'nora', administradores: ['nora'] });
    temporada = await M.Temporada.create({ competencia: comp._id, nombre: '2027', fechaInicio: new Date(), creadoPor: 'nora' });
  });

  it('no inscribe ni le carga partidos a un equipo ajeno; sí al propio', async () => {
    expect((await sumar()).status).toBe(409);
    expect((await pedir('post', '/participaciones', 'nora', { equipo: id(otros), temporada: id(temporada) })).status).toBe(201);
    expect((await M.Equipo.findById(otros._id)).verificado).not.toBe(true);
    const propia = await M.PT.findOne({ equipo: otros._id });
    expect((await pedir('put', `/participaciones/${id(propia)}`, 'nora', { equipo: id(osos) })).status).toBe(409);
    expect((await jugar()).status).toBe(409);
    expect(await M.Partido.countDocuments()).toBe(0);
    // Un amistoso ya cargado tampoco se puede meter después, ni cambiarle el equipo a un partido.
    const amistoso = await M.Partido.create({ modalidad: 'Foam', categoria: 'Mixto', fecha: new Date(), equipoLocal: otros._id, equipoVisitante: osos._id, creadoPor: 'nora' });
    expect((await pedir('put', `/partidos/${id(amistoso)}`, 'nora', { competencia: id(comp) })).status).toBe(409);
    const propio = await M.Partido.create({ competencia: comp._id, modalidad: 'Foam', categoria: 'Mixto', fecha: new Date(), equipoLocal: otros._id, equipoVisitante: otros._id, creadoPor: 'nora' });
    expect((await pedir('post', '/equipo-partido', 'nora', { partido: id(propio), equipo: id(osos), esLocal: true })).status).toBe(409);
  });

  it('un pedido hecho por una cuenta ajena no reemplaza el sí del equipo', async () => {
    const pedido = (creadoPor) => M.Solicitud.create({ tipo: 'participacion-temporada-crear', creadoPor, datosPropuestos: { equipoId: id(osos), temporadaId: id(temporada) } });
    const complice = await pedido('beto');
    expect((await pedir('put', `/solicitudes/${id(complice)}`, 'nora', { estado: 'aceptado' })).status).toBe(409);
    expect(await M.PT.countDocuments()).toBe(0);
    const invitacion = await pedido('nora');
    expect((await pedir('put', `/solicitudes/${id(invitacion)}`, 'dt', { estado: 'aceptado' })).status).toBe(200);
    expect((await M.PT.findOne({ equipo: osos._id })).estado).toBe('activo');
    expect((await M.Equipo.findById(osos._id)).verificado).not.toBe(true);
    await pedir('post', '/participaciones', 'nora', { equipo: id(otros), temporada: id(temporada) });
    expect((await jugar()).status).toBe(201);
  });

  it('una reconocida sigue como siempre y reconoce a sus equipos', async () => {
    await afiliar(base, org._id);
    expect((await sumar()).status).toBe(201);
    expect((await M.Equipo.findById(osos._id)).verificado).toBe(true);
  });
});
