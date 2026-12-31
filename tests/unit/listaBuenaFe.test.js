import { afterAll, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, _res, next) => { req.user = { uid: req.headers['x-uid'], id: req.headers['x-uid'], rol: 'lector' }; next(); },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const M = {};
let mongo, app, pt, ids, ajeno;

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  for (const [k, v] of Object.entries({
    Org: 'Organizacion', Competencia: 'Competencia/Competencia', Temporada: 'Competencia/Temporada', Equipo: 'Equipo/Equipo', PT: 'Equipo/ParticipacionTemporada',
    Jugador: 'Jugador/Jugador', JE: 'Jugador/JugadorEquipo', JT: 'Jugador/JugadorTemporada', JC: 'Jugador/JugadorCompetencia', Solicitud: 'SolicitudEdicion', Aviso: 'Notificacion', Usuario: 'Usuario',
  })) M[k] = await cargar(`models/${v}.js`);
  await Promise.all(Object.values(M).map((m) => m.syncIndexes()));
  app = express();
  app.use(express.json());
  app.use('/jt', await cargar('routes/Jugadores/jugadorTemporada.js'));
  app.use('/avisos', await cargar('routes/notificaciones.js'));
  app.use('/sol', await cargar('routes/solicitudEdicion.js'));
  jest.spyOn(console, 'log').mockImplementation(() => {});
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

beforeEach(async () => {
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  // 'jefa' administra la organización y no figura en la competencia, que creó otra persona.
  const org = await M.Org.create({ nombre: 'Org', creadoPor: 'jefa', administradores: ['jefa'] });
  const competencia = await M.Competencia.create({
    nombre: 'Liga', organizacion: org._id, modalidad: 'Foam', categoria: 'Femenino', tipo: 'liga', fechaInicio: new Date(), creadoPor: 'otra', administradores: ['otra'],
  });
  const temporada = await M.Temporada.create({ competencia: competencia._id, nombre: '2027', creadoPor: 'otra' });
  const [osos, lobos] = await M.Equipo.create([{ nombre: 'Osos', creadoPor: 'dt', administradores: ['dt'] }, { nombre: 'Lobos', creadoPor: 'dt2' }], { ordered: true });
  pt = await M.PT.create({ equipo: osos._id, temporada: temporada._id, creadoPor: 'otra' });
  const fichar = async (nombre, genero, equipo) => {
    const j = await M.Jugador.create({ nombre, genero, creadoPor: 'dt' });
    return String((await M.JE.create({ jugador: j._id, equipo: equipo._id, origen: 'equipo', creadoPor: 'dt' }))._id);
  };
  ids = { ana: await fichar('Ana', 'femenino', osos), eva: await fichar('Eva', 'otro', osos), leo: await fichar('Leo', 'masculino', osos) };
  ajeno = await fichar('Pia', 'femenino', lobos);
});

const mandar = (uid, jugadoresEquipo) => request(app).post('/jt/lote').set('x-uid', uid).send({ participacionTemporada: String(pt._id), jugadoresEquipo });
const listas = async (uid) => (await request(app).get('/jt/listas').query({ equipo: String(pt.equipo) }).set('x-uid', uid)).body;
const resolver = (uid, id, cuerpo) => request(app).put(`/sol/${id}`).set('x-uid', uid).send(cuerpo);
const avisosDe = async (usuario, n) => {
  for (let i = 0; i < 40 && await M.Aviso.countDocuments({ usuario }) < n; i += 1) await new Promise((ok) => { setTimeout(ok, 50); });
  return M.Aviso.find({ usuario }).sort('createdAt').lean();
};

it('la organización anota a todos de una y el equipo recibe un solo aviso', async () => {
  const r = await mandar('jefa', [ids.ana, ids.eva]);
  expect([r.status, r.body]).toEqual([200, { cantidad: 2, pendiente: false }]);
  expect(await M.JT.countDocuments({ participacionTemporada: pt._id, estado: 'aceptado' })).toBe(2);
  expect(await M.JC.countDocuments()).toBe(2);
  const avisos = await avisosDe('dt', 1);
  expect(avisos.map((a) => [a.app, a.link])).toEqual([['dt', '/equipo']]);
  expect(avisos[0].mensaje).toMatch(/2 jugadores.*Ana.*Eva/);
  expect((await mandar('jefa', [ids.ana])).status).toBe(409);
  expect((await listas('dt'))[0]).toMatchObject({ anotados: 2, pendientes: [], rechazo: null });
});

it('el equipo manda la lista, la puede cambiar, y la organización la aprueba de una vez', async () => {
  expect((await mandar('dt', [ids.ana])).body).toEqual({ cantidad: 1, pendiente: true });
  expect((await mandar('dt', [ids.ana, ids.eva])).body).toEqual({ cantidad: 2, pendiente: true });
  const [solicitud, ...mas] = await M.Solicitud.find().lean();
  expect(mas).toHaveLength(0);
  expect(await M.JT.countDocuments()).toBe(0);
  expect((await listas('dt'))[0].pendientes).toHaveLength(2);

  const bandeja = (await request(app).get('/sol').query({ scope: 'aprobables', estado: 'pendiente' }).set('x-uid', 'jefa')).body;
  const fila = (bandeja.solicitudes ?? bandeja.items ?? bandeja.data ?? bandeja)[0];
  expect([fila.contexto.equipo.nombre, [...fila.contexto.jugadores].sort()]).toEqual(['Osos', ['Ana', 'Eva']]);

  expect((await resolver('dt', solicitud._id, { estado: 'aceptado' })).status).toBe(403);
  // Mientras esperaba, la organización ya anotó a una: no se duplica ni se traba.
  await mandar('jefa', [ids.ana]);
  expect((await resolver('jefa', solicitud._id, { estado: 'aceptado' })).status).toBe(200);
  expect(await M.JT.countDocuments({ participacionTemporada: pt._id })).toBe(2);
  expect((await avisosDe('dt', 2)).map((a) => [a.titulo, a.app])).toContainEqual(['Aprobaron la lista de Liga 2027', 'dt']);
});

it('si la rechazan, el equipo ve el motivo y puede mandar otra', async () => {
  await mandar('dt', [ids.ana]);
  const { _id } = await M.Solicitud.findOne().lean();
  expect((await resolver('jefa', _id, { estado: 'rechazado', motivoRechazo: 'Falta gente' })).status).toBe(200);
  expect((await listas('dt'))[0]).toMatchObject({ pendientes: [], rechazo: 'Falta gente' });
  await mandar('dt', [ids.ana, ids.eva]);
  expect((await listas('dt'))[0]).toMatchObject({ rechazo: null });
});

it('no deja anotar a quien no corresponde ni a quien no tiene permiso', async () => {
  const otraCategoria = await mandar('jefa', [ids.ana, ids.leo]);
  expect([otraCategoria.status, otraCategoria.body.message]).toEqual([400, 'No pueden jugar en la categoría Femenino: Leo.']);
  expect((await mandar('jefa', [ajeno])).status).toBe(400);
  expect((await mandar('dt2', [ids.ana])).status).toBe(403);
  expect((await mandar('jefa', [])).status).toBe(400);
  expect((await mandar('jefa', [{ $ne: null }])).status).toBe(400);
  expect(await listas('dt2')).toEqual([]);
  // El equipo no puede saltearse a la organización por otro camino.
  expect((await request(app).post('/jt').set('x-uid', 'dt').send({ participacionTemporada: String(pt._id), jugadorEquipo: ids.ana })).status).toBe(403);
  expect((await request(app).post('/sol').set('x-uid', 'dt').send({ tipo: 'jugador-temporada-crear', datosPropuestos: { participacionTemporadaId: String(pt._id), jugadorEquipoIds: [ids.ana], jugadorEquipoId: ids.ana, rol: 'jugador', estado: 'aceptado' } })).status).toBe(400);
  expect(await M.JT.countDocuments()).toBe(0);
});

it('al anotar se cierran solos los pedidos que ya no hacen falta', async () => {
  const deAUno = (id) => ({ tipo: 'jugador-temporada-crear', creadoPor: 'jefa', datosPropuestos: { participacionTemporadaId: String(pt._id), jugadorEquipoId: id } });
  await M.Solicitud.create([deAUno(ids.ana), deAUno(ids.leo)], { ordered: true });
  await mandar('dt', [ids.ana, ids.eva]);
  const pendientes = () => M.Solicitud.countDocuments({ estado: 'pendiente' });
  await mandar('jefa', [ids.ana]);
  expect(await pendientes()).toBe(2); // Falta Eva en la lista, y el de Leo es de otro jugador.
  await mandar('jefa', [ids.eva]);
  expect(await pendientes()).toBe(1);
  await avisosDe('dt', 2); // Que no lleguen durante la prueba que sigue.
});

it('un aviso dice de quién se trata, abre en el panel de cada uno y se va cuando el pedido se resuelve', async () => {
  const pedido = await request(app).post('/sol').set('x-uid', 'otra').send({
    tipo: 'jugador-temporada-crear', datosPropuestos: { participacionTemporadaId: String(pt._id), jugadorEquipoId: ids.ana, rol: 'jugador', estado: 'aceptado' },
  });
  expect(pedido.status).toBe(201);
  const [delEquipo] = await avisosDe('dt', 1);
  expect([delEquipo.app, delEquipo.titulo]).toEqual(['dt', 'Piden anotar un jugador en la lista']);
  expect(delEquipo.mensaje).toMatch(/^Ana · Osos · Liga 2027\./);
  expect((await avisosDe('jefa', 1)).map((a) => a.app)).toEqual(['organizaciones']);

  const campana = async () => { const { body } = await request(app).get('/avisos').set('x-uid', 'dt'); return [body.items.length, body.total, body.noLeidas]; };
  expect(await campana()).toEqual([1, 1, 1]);
  await mandar('jefa', [ids.ana]);
  await avisosDe('dt', 2);
  // Queda sólo el de «la organización anotó a…».
  expect(await campana()).toEqual([1, 1, 1]);
  expect((await request(app).get('/avisos').set('x-uid', 'dt')).body.items[0].titulo).toBe('Lista de Liga 2027');
});
