import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { respondenPrimero, pasarFicha } from '../../src/utils/reclamosJugador.js';

// El "token" de prueba es "uid" o "uid:admin". Permisos, transacciones y base son reales.
jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, res, next) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({});
    const [uid, rol] = token.split(':');
    req.user = { uid, rol: rol || 'usuario' };
    return next();
  },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({
  cargarRolDesdeBD: (_req, _res, next) => next(),
}));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
let mongo; let app; let servicio;
const M = {};
const JEFE = 'jefe:admin';

beforeAll(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  M.Jugador = await cargar('models/Jugador/Jugador.js');
  M.Solicitud = await cargar('models/SolicitudEdicion.js');
  M.Notificacion = await cargar('models/Notificacion.js');
  M.Usuario = await cargar('models/Usuario.js');
  servicio = await import('../../src/services/reclamosJugadorService.js');
  app = express();
  app.use(express.json());
  app.use('/jugadores', await cargar('routes/Jugadores/jugadores.js'));
  app.use('/solicitudes', await cargar('routes/solicitudEdicion.js'));
  await Promise.all(Object.values(mongoose.models).map((m) => m.createCollection().catch(() => {})));
}, 120000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
  await M.Usuario.collection.insertMany(
    ['jefe', 'duenio', 'nuevo', 'creador', 'dt'].map((_id) => ({ _id, nombre: _id, email: `${_id}@x.com`, rol: _id === 'jefe' ? 'admin' : 'usuario' })),
  );
});

const pedir = (metodo, ruta, user, body) => {
  const r = request(app)[metodo](ruta).set('Authorization', user);
  return body === undefined ? r : r.send(body);
};
const ficha = async (extra = {}) => {
  const { insertedId } = await M.Jugador.collection.insertOne({ nombre: 'Ana', administradores: [], ...extra });
  return String(insertedId);
};
const conDuenio = () => ficha({ userId: 'duenio', perfilReclamado: true, creadoPor: 'creador', administradores: ['duenio', 'creador'] });
const reclamar = (id, user = 'nuevo', motivo = 'Soy yo, jugué en Lobos') => pedir('post', `/jugadores/${id}/claim`, user, { motivo });
const resolver = (id, user, estado, motivoRechazo) => pedir('put', `/solicitudes/${id}`, user, { estado, motivoRechazo });
const bandeja = async (user, scope = 'aprobables') =>
  (await pedir('get', `/solicitudes?tipo=jugador-claim&estado=pendiente&scope=${scope}`, user)).body.solicitudes;
const avisos = async (usuario, cuantos) => {
  // Los avisos salen en segundo plano: esperarlos.
  for (let i = 0; i < 50; i += 1) {
    const lista = await M.Notificacion.find({ usuario }).lean();
    if (lista.length >= cuantos) return lista;
    await new Promise((r) => setTimeout(r, 40));
  }
  return M.Notificacion.find({ usuario }).lean();
};
const envejecer = (id, dias) =>
  M.Solicitud.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: new Date(Date.now() - dias * 86400000) } });

describe('reglas', () => {
  const j = { userId: 'duenio', creadoPor: 'creador', administradores: ['duenio', 'otro'] };
  it('con dueño, el reclamo lo responde sólo el dueño', () => {
    expect(respondenPrimero('jugador-claim', j, 'nuevo')).toEqual(['duenio']);
  });
  it('sin dueño, quienes la gestionan, nunca quien lo pide', () => {
    expect(respondenPrimero('jugador-claim', { ...j, userId: null }, 'otro')).toEqual(['creador', 'duenio']);
  });
  it('administrarla lo puede aceptar cualquiera de los que ya la manejan', () => {
    expect(respondenPrimero('usuario-solicitar-admin-jugador', j, 'nuevo')).toEqual(['duenio', 'creador', 'otro']);
  });
  it('al pasar la ficha, el dueño anterior no conserva ningún permiso', () => {
    const f = { userId: 'a', creadoPor: 'a', administradores: ['a', 'b'] };
    expect(pasarFicha(f, 'c')).toEqual({ duenioAnterior: 'a' });
    expect(f).toMatchObject({ userId: 'c', creadoPor: 'c', administradores: ['b', 'c'] });
  });
});

describe('ficha libre', () => {
  it('avisa a quien la creó, que la aprueba y queda vinculada', async () => {
    const id = await ficha({ creadoPor: 'creador' });
    const r = await reclamar(id, 'nuevo', undefined);
    expect(r.status).toBe(201);
    expect(r.body.disputa).toBe(false);
    expect((await avisos('creador', 1))[0]).toMatchObject({ app: 'manager', titulo: 'Reclaman un jugador' });
    expect(await bandeja(JEFE)).toHaveLength(0);
    expect((await resolver(r.body.solicitudId, 'creador', 'aceptado')).status).toBe(200);
    expect((await M.Jugador.findById(id)).userId).toBe('nuevo');
  });
  it('si nadie la maneja, le llega directo a Overtime', async () => {
    const id = await ficha();
    await reclamar(id);
    expect(await avisos('jefe', 1)).toHaveLength(1);
    expect(await bandeja(JEFE)).toHaveLength(1);
  });
  it('el rechazo de quien la maneja cierra el pedido', async () => {
    const id = await ficha({ creadoPor: 'creador' });
    const { body } = await reclamar(id);
    expect((await resolver(body.solicitudId, 'creador', 'rechazado', 'no')).body.estado).toBe('rechazado');
  });
  it('dos reclamos aprobados a la vez: gana uno solo', async () => {
    const id = await ficha({ creadoPor: 'creador' });
    const a = await reclamar(id, 'nuevo');
    const b = await reclamar(id, 'dt');
    const rs = await Promise.all([a, b].map((r) => resolver(r.body.solicitudId, 'creador', 'aceptado')));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    const j = await M.Jugador.findById(id).lean();
    expect(j.administradores).toEqual([j.userId]);
  });
});

describe('ficha libre con email confirmado: es suya en el momento', () => {
  const confirmar = (...ids) => M.Usuario.collection.updateMany({ _id: { $in: ids } }, { $set: { emailVerificado: true } });
  const estado = (user) => pedir('get', '/jugadores/me/reclamo', user).then((r) => r.body);

  it('la vincula, avisa a quien la manejaba (que la sigue administrando) y deja registro', async () => {
    await confirmar('nuevo');
    const id = await ficha({ creadoPor: 'creador', administradores: ['creador'] });
    const r = await reclamar(id, 'nuevo', undefined);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ vinculado: true, jugador: { _id: id, nombre: 'Ana' } });
    expect(await M.Jugador.findById(id).lean()).toMatchObject({ userId: 'nuevo', perfilReclamado: true, creadoPor: 'creador', administradores: ['creador', 'nuevo'] });
    expect((await avisos('creador', 1))[0]).toMatchObject({ titulo: 'Un jugador ya tiene dueño' });
    expect(await M.Solicitud.find({ entidad: id }).lean()).toMatchObject([{ estado: 'aceptado', creadoPor: 'nuevo' }]);
    expect(await estado('nuevo')).toEqual({ ficha: { _id: id, nombre: 'Ana' }, pendiente: null });
  });
  it('una con dueño nunca es automática', async () => {
    await confirmar('nuevo');
    const id = await conDuenio();
    expect((await reclamar(id)).body).toMatchObject({ vinculado: false, disputa: true, faltaConfirmarEmail: false });
    expect((await M.Jugador.findById(id)).userId).toBe('duenio');
  });
  it('dos personas a la vez: gana una sola', async () => {
    await confirmar('nuevo', 'dt');
    const id = await ficha({ creadoPor: 'creador' });
    const rs = await Promise.all(['nuevo', 'dt'].map((u) => reclamar(id, u)));
    expect(rs.filter((r) => r.body.vinculado)).toHaveLength(1);
    const j = await M.Jugador.findById(id).lean();
    expect(j.administradores).toEqual([j.userId]);
  });
  it('la misma persona, dos fichas a la vez: se queda con una sola', async () => {
    await confirmar('nuevo');
    const ids = await Promise.all([1, 2, 3].map(() => ficha({ creadoPor: 'creador' })));
    await Promise.all(ids.map((id) => reclamar(id)));
    expect(await M.Jugador.countDocuments({ userId: 'nuevo' })).toBe(1);
  });
  it('si ya se la rechazaron, la decide alguien', async () => {
    const id = await ficha({ creadoPor: 'creador' });
    const { body } = await reclamar(id);
    await resolver(body.solicitudId, 'creador', 'rechazado', 'no sos vos');
    await confirmar('nuevo');
    expect((await reclamar(id)).body).toMatchObject({ vinculado: false, faltaConfirmarEmail: false });
    expect((await M.Jugador.findById(id)).userId).toBeFalsy();
  });
  it('sin confirmar queda pedido; al confirmar el email se completa solo', async () => {
    const id = await ficha({ creadoPor: 'creador' });
    expect((await reclamar(id)).body).toMatchObject({ vinculado: false, faltaConfirmarEmail: true });
    expect((await estado('nuevo')).pendiente).toEqual({ jugadorId: id, nombre: 'Ana', faltaConfirmarEmail: true });
    expect(await servicio.completarReclamoPendiente('nuevo')).toBeNull();
    await confirmar('nuevo');
    expect(await servicio.completarReclamoPendiente('nuevo')).toEqual({ _id: id, nombre: 'Ana' });
    expect((await M.Jugador.findById(id)).userId).toBe('nuevo');
    expect(await M.Solicitud.countDocuments({ entidad: id, estado: 'aceptado' })).toBe(1);
  });
  it('si mientras tanto se la quedó otro, el pedido sigue pendiente', async () => {
    const id = await ficha({ creadoPor: 'creador' });
    await reclamar(id);
    await confirmar('nuevo', 'dt');
    expect((await reclamar(id, 'dt')).body.vinculado).toBe(true);
    expect(await servicio.completarReclamoPendiente('nuevo')).toBeNull();
    expect(await M.Solicitud.findOne({ creadoPor: 'nuevo' }).lean()).toMatchObject({ estado: 'pendiente' });
    expect((await M.Jugador.findById(id)).userId).toBe('dt');
  });
  it('con un pedido por otra ficha, dice por cuál', async () => {
    await reclamar(await ficha({ creadoPor: 'creador' }));
    const r = await reclamar(await ficha({ nombre: 'Beto', creadoPor: 'creador' }));
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ codigo: 'RECLAMO_PENDIENTE', message: expect.stringContaining('por Ana') });
  });
});

describe('búsqueda de jugadores', () => {
  it.each(['Juan Gómez', 'juan gomez', 'Gomez Juan', ' Juan   Gomez ', '@juan.g'])('%s encuentra a los dos Gómez', async (q) => {
    await ficha({ nombre: 'Juan Gomez', tag: 'juan.gomez' });
    await ficha({ nombre: 'Juan Gómez', tag: 'juan.gomez2' });
    await ficha({ nombre: 'Juan Pérez', tag: 'juan.perez' });
    const r = await request(app).get('/jugadores').query({ search: q });
    expect(r.body.total).toBe(2);
  });
  it('no interpreta símbolos como patrón', async () => {
    await ficha({ nombre: 'Franco (almafuerte)' });
    expect((await request(app).get('/jugadores').query({ search: '(alma' })).body.total).toBe(1);
    expect((await request(app).get('/jugadores').query({ search: '.*' })).body.total).toBe(0);
  });
});

describe('disputa', () => {
  it('pide un motivo', async () => {
    const r = await pedir('post', `/jugadores/${await conDuenio()}/claim`, 'nuevo');
    expect(r.status).toBe(400);
    expect(r.body.codigo).toBe('RECLAMO_REQUIERE_MOTIVO');
    expect(r.body.message).toMatch(/ya ha sido reclamado por otro/);
  });
  it('le llega sólo al dueño; si acepta, la ficha cambia de manos', async () => {
    const id = await conDuenio();
    const { body } = await reclamar(id);
    expect(body.disputa).toBe(true);
    const [suya] = await bandeja('duenio');
    expect(suya.contexto.reclamo).toMatchObject({ disputa: true, escaladaPor: null });
    expect(await bandeja('creador')).toHaveLength(0);
    expect(await bandeja(JEFE)).toHaveLength(0);
    expect((await resolver(body.solicitudId, 'creador', 'aceptado')).status).toBe(403);
    expect((await resolver(body.solicitudId, 'nuevo', 'aceptado')).status).toBe(403);
    expect((await resolver(body.solicitudId, 'duenio', 'aceptado')).status).toBe(200);
    expect(await M.Jugador.findById(id).lean()).toMatchObject({ userId: 'nuevo', administradores: ['creador', 'nuevo'] });
  });
  it('si el dueño dice que no, pasa a Overtime y el dueño no puede responder dos veces', async () => {
    const id = await conDuenio();
    const { body } = await reclamar(id);
    const r = await resolver(body.solicitudId, 'duenio', 'rechazado', 'Soy yo desde 2020');
    expect(r.body).toMatchObject({ estado: 'pendiente', escaladaPor: 'desacuerdo', respuestaDuenio: 'Soy yo desde 2020' });
    expect(r.body.contexto.reclamo.escaladaPor).toBe('desacuerdo');
    expect((await resolver(body.solicitudId, 'duenio', 'rechazado', 'no')).status).toBe(409);
    expect(await avisos('jefe', 1)).toHaveLength(1);
    expect((await avisos('nuevo', 1))[0].titulo).toBe('Tu reclamo lo revisa Overtime');
    expect(await bandeja(JEFE)).toHaveLength(1);
    expect((await resolver(body.solicitudId, JEFE, 'aceptado')).status).toBe(200);
    expect((await M.Jugador.findById(id)).userId).toBe('nuevo');
    expect((await avisos('duenio', 2)).map((n) => n.titulo)).toContain('Tu jugador pasó a otra cuenta');
  });
  it('el rechazo de Overtime sí la cierra', async () => {
    const id = await conDuenio();
    const { body } = await reclamar(id);
    expect((await resolver(body.solicitudId, JEFE, 'rechazado', 'no corresponde')).body.estado).toBe('rechazado');
    expect((await M.Jugador.findById(id)).userId).toBe('duenio');
  });
  it('a los 7 días sin respuesta pasa a Overtime, una sola vez', async () => {
    const { body } = await reclamar(await conDuenio());
    await envejecer(body.solicitudId, 6);
    expect(await servicio.escalarSinRespuesta()).toBe(0);
    await envejecer(body.solicitudId, 8);
    expect(await servicio.escalarSinRespuesta()).toBe(1);
    expect(await servicio.escalarSinRespuesta()).toBe(0);
    expect(await avisos('jefe', 1)).toHaveLength(1);
    const [s] = await bandeja(JEFE);
    expect(s.contexto.reclamo.escaladaPor).toBe('sin_respuesta');
  });
  it('un tercero no ve el reclamo en la lista general', async () => {
    await reclamar(await conDuenio());
    const lista = (user) => pedir('get', '/solicitudes', user).then((r) => r.body.solicitudes);
    expect(await lista('dt')).toHaveLength(0);
    expect(await lista('nuevo')).toHaveLength(1);
    expect(await lista('duenio')).toHaveLength(1);
  });
});

describe('administrar otro jugador', () => {
  const admin = (id, user) => pedir('post', '/solicitudes', user, {
    tipo: 'usuario-solicitar-admin-jugador', entidad: id, datosPropuestos: { jugadorId: id, motivo: 'Es mi hija' },
  });
  it('se puede teniendo jugador propio, y al aceptarla el dueño no cambia', async () => {
    await ficha({ userId: 'nuevo', perfilReclamado: true });
    const id = await conDuenio();
    const r = await admin(id, 'nuevo');
    expect(r.status).toBe(201);
    expect((await avisos('duenio', 1))[0]).toMatchObject({ app: 'manager', titulo: 'Piden administrar un jugador' });
    expect((await admin(id, 'nuevo')).status).toBeGreaterThanOrEqual(400);
    expect((await resolver(r.body._id, 'duenio', 'aceptado')).status).toBe(200);
    expect(await M.Jugador.findById(id).lean()).toMatchObject({ userId: 'duenio', administradores: ['duenio', 'creador', 'nuevo'] });
  });
  it('no lo pide quien ya la administra, ni sobre una ficha que no existe', async () => {
    expect((await admin(await conDuenio(), 'creador')).status).toBe(400);
    expect((await admin(String(new mongoose.Types.ObjectId()), 'nuevo')).status).toBe(404);
  });
  it('el reclamo no se puede crear por la ruta general', async () => {
    const id = await conDuenio();
    const r = await pedir('post', '/solicitudes', 'nuevo', { tipo: 'jugador-claim', entidad: id, datosPropuestos: { jugadorId: id } });
    expect(r.status).toBe(400);
  });
});
