import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, res, next) => {
    const uid = req.headers.authorization;
    if (!uid) return res.status(401).json({});
    req.user = { uid, rol: 'lector' };
    return next();
  },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const HORA = 3600e3;
const M = {};
let app, mongo, equipo, rival, partido, j, historialDeFormacion;
const pedir = (metodo, ruta, user, body) => {
  const r = request(app)[metodo](ruta).set('Authorization', user);
  return body === undefined ? r : r.send(body);
};
const clave = () => ({ equipo: String(equipo), partido: String(partido) });
const guardar = (convocados, espera = [], extra = {}) =>
  pedir('put', '/convocatorias', 'dt', { ...clave(), convocados: convocados.map(String), espera: espera.map(String), ...extra });
const enviar = () => pedir('post', '/convocatorias/enviar', 'dt', clave());
const ver = async (user = 'dt') => (await pedir('get', `/convocatorias?equipo=${equipo}&partido=${partido}`, user)).body;
const mias = async (user) => (await pedir('get', '/convocatorias/mias', user)).body.convocatorias;
const responder = async (user, respuesta, extra = {}) => {
  const c = await M.Convocatoria.findOne().lean();
  return pedir('put', `/convocatorias/${c._id}/respuesta`, user, { respuesta, ...extra });
};
const avisos = async (tipo, cantidad) => {
  for (let i = 0; i < 50; i += 1) {
    const lista = await M.Notificacion.find({ tipo }).lean();
    if (lista.length >= cantidad) return lista;
    await new Promise((r) => { setTimeout(r, 20); });
  }
  return M.Notificacion.find({ tipo }).lean();
};
const cambiarPartido = (datos) => M.Partido.collection.updateOne({ _id: partido }, { $set: datos });

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  M.Usuario = await cargar('models/Usuario.js');
  M.Sede = await cargar('models/Sede/Sede.js');
  M.Equipo = await cargar('models/Equipo/Equipo.js');
  M.Miembro = await cargar('models/Equipo/MiembroEquipo.js');
  M.Jugador = await cargar('models/Jugador/Jugador.js');
  M.Contrato = await cargar('models/Jugador/JugadorEquipo.js');
  M.JugadorPartido = await cargar('models/Jugador/JugadorPartido.js');
  M.Manual = await cargar('models/Jugador/EstadisticasJugadorPartidoManual.js');
  await cargar('models/Equipo/ParticipacionFase.js');
  M.Partido = await cargar('models/Partido/Partido.js');
  M.Convocatoria = await cargar('models/Equipo/Convocatoria.js');
  M.Entrenamiento = await cargar('models/Equipo/Entrenamiento.js');
  M.Ejercicio = await cargar('models/Equipo/Ejercicio.js');
  M.Formacion = await cargar('models/Equipo/Formacion.js');
  M.Notificacion = await cargar('models/Notificacion.js');
  app = express();
  app.use(express.json());
  app.use('/convocatorias', await cargar('routes/Equipos/convocatorias.js'));
  app.use('/entrenamientos', await cargar('routes/Equipos/entrenamientos.js'));
  const estrategia = await import('../../src/routes/Equipos/estrategia.js');
  historialDeFormacion = estrategia.historialDeFormacion;
  app.use('/estrategia', estrategia.default);
  await Promise.all(Object.values(M).map((m) => m.init()));
}, 120000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  equipo = new mongoose.Types.ObjectId();
  rival = new mongoose.Types.ObjectId();
  partido = new mongoose.Types.ObjectId();
  await M.Equipo.collection.insertMany([
    { _id: equipo, nombre: 'Lobos', creadoPor: 'jefa', administradores: ['jefa'] },
    { _id: rival, nombre: 'Osos', creadoPor: 'otra', administradores: ['otra'] },
  ]);
  for (const [usuarioId, rol] of [['dt', 'entrenador'], ['video', 'video_analista'], ['ana', 'jugador']]) {
    await M.Miembro.collection.insertOne({ equipo, usuarioId, rol, roles: [rol], permisos: [], estado: 'activo' });
  }
  j = {};
  for (const n of ['ana', 'bea', 'caro', 'dani', 'eli', 'fer']) {
    j[n] = (await M.Jugador.collection.insertOne({ nombre: n, ...(n === 'fer' ? {} : { userId: n }) })).insertedId;
    await M.Contrato.collection.insertOne({ jugador: j[n], equipo, estado: 'aceptado', desde: new Date('2020-01-01'), hasta: null });
  }
  await M.Partido.collection.insertOne({
    _id: partido, equipoLocal: equipo, equipoVisitante: rival, modalidad: 'Foam', categoria: 'Libre', estado: 'programado',
    fecha: new Date(Date.now() + 72 * HORA), creadoPor: 'jefa', administradores: [],
  });
});

describe('enviar y responder', () => {
  it('nadie se entera hasta que se envía, y quien está en espera tampoco después', async () => {
    await guardar([j.ana, j.bea], [j.caro]);
    expect(await mias('ana')).toEqual([]);
    expect((await enviar()).status).toBe(200);
    expect(await avisos('convocatoria-convocado', 2)).toHaveLength(2);
    expect(await mias('caro')).toEqual([]);
    expect((await responder('caro', 'voy')).status).toBe(404);
    const [mia] = await mias('ana');
    expect(mia).toMatchObject({ rival: 'Osos', abierta: true, respuesta: 'sin_respuesta' });
    expect(JSON.stringify(mia)).not.toContain('caro');
  });

  it('el motivo lo ve el staff y no los compañeros; el aviso trae al primero en espera', async () => {
    await guardar([j.ana, j.bea], [j.caro]);
    await enviar();
    await responder('ana', 'no_voy', { motivo: 'Esguince' });
    expect((await ver()).convocatoria.jugadores[0]).toMatchObject({ respuesta: 'no_voy', motivo: 'Esguince' });
    const deBea = await mias('bea');
    expect(deBea[0].convocados[0].respuesta).toBe('no_voy');
    expect(JSON.stringify(deBea)).not.toContain('Esguince');
    const [aviso] = await avisos('convocatoria-respuesta', 2);
    expect(aviso.mensaje).toContain('caro');
    expect(aviso.titulo).not.toContain('Urgente');
  });

  it('una baja a menos de 24 horas es urgente', async () => {
    await cambiarPartido({ fecha: new Date(Date.now() + 5 * HORA) });
    await guardar([j.ana]);
    await enviar();
    await responder('ana', 'no_voy');
    expect((await avisos('convocatoria-respuesta', 2))[0].titulo).toContain('Urgente');
  });

  it('el staff responde por quien no tiene cuenta; si después contesta el jugador, vale lo suyo', async () => {
    await guardar([j.ana, j.fer]);
    await enviar();
    for (const id of [j.fer, j.ana]) {
      expect((await pedir('put', '/convocatorias/respuesta-staff', 'dt', { ...clave(), jugador: String(id), respuesta: 'voy' })).status).toBe(200);
    }
    await responder('ana', 'no_voy');
    const [ana, fer] = (await ver()).convocatoria.jugadores;
    expect(ana).toMatchObject({ respuesta: 'no_voy', porStaff: false });
    expect(fer).toMatchObject({ respuesta: 'voy', porStaff: true });
    expect((await avisos('convocatoria-respuesta', 2))[0].mensaje).toContain('había cargado el staff');
  });

  it('cambiar la lista conserva respuestas y avisa a quien entra y a quien sale', async () => {
    await guardar([j.ana, j.bea], [j.caro]);
    await enviar();
    await avisos('convocatoria-convocado', 2);
    await responder('ana', 'voy');
    await guardar([j.ana, j.caro]);
    expect((await ver()).convocatoria.jugadores.map((x) => x.respuesta)).toEqual(['voy', 'sin_respuesta']);
    expect((await avisos('convocatoria-convocado', 3)).map((a) => a.usuario)).toContain('caro');
    expect((await avisos('convocatoria-cambiada', 1)).map((a) => a.usuario)).toEqual(['bea']);
  });

  it('dos respuestas a la vez no se pisan', async () => {
    await guardar([j.ana, j.bea, j.caro, j.dani]);
    await enviar();
    const r = await Promise.all(['ana', 'bea', 'caro', 'dani'].map((u) => responder(u, 'voy')));
    expect(r.map((x) => x.status)).toEqual([200, 200, 200, 200]);
    expect((await ver()).convocatoria.jugadores.every((x) => x.respuesta === 'voy')).toBe(true);
  });

  it('sin fecha confirmada queda en borrador, y empezado el partido no se responde', async () => {
    await cambiarPartido({ fechaConfirmada: false });
    await guardar([j.ana]);
    expect((await enviar()).status).toBe(409);
    await cambiarPartido({ fechaConfirmada: true });
    await enviar();
    await cambiarPartido({ estado: 'en_juego' });
    expect((await responder('ana', 'voy')).status).toBe(409);
  });

  it('respeta los permisos', async () => {
    expect((await pedir('get', `/convocatorias?equipo=${equipo}&partido=${partido}`, 'ana')).status).toBe(403);
    expect((await pedir('get', `/convocatorias?equipo=${equipo}&partido=${partido}`, 'video')).status).toBe(200);
    expect((await pedir('put', '/convocatorias', 'video', { ...clave(), convocados: [] })).status).toBe(403);
    expect((await pedir('get', `/convocatorias?equipo=${rival}&partido=${partido}`, 'dt')).status).toBe(403);
    expect((await guardar([new mongoose.Types.ObjectId()])).status).toBe(400);
  });
});

describe('cuando cambia el partido', () => {
  const enviada = async () => {
    await guardar([j.ana]);
    await enviar();
    await responder('ana', 'voy');
  };
  // Mediodía en Argentina, para que mover una hora no cambie de día.
  const base = () => { const d = new Date(Date.now() + 96 * HORA); d.setUTCHours(15, 0, 0, 0); return d; };

  it('otro día vuelve a preguntar y recuerda lo anterior', async () => {
    await enviada();
    await cambiarPartido({ fecha: new Date(Date.now() + 120 * HORA) });
    expect((await mias('ana'))[0]).toMatchObject({ respuesta: 'sin_respuesta', respuestaPrevia: 'voy' });
    expect(await avisos('convocatoria-cambiada', 1)).toHaveLength(1);
    await mias('ana');
    expect(await M.Notificacion.countDocuments({ tipo: 'convocatoria-cambiada' })).toBe(1);
  });

  it('una hora o la cancha sólo avisan', async () => {
    await cambiarPartido({ fecha: base() });
    await enviada();
    await cambiarPartido({ fecha: new Date(+base() + HORA), cancha: '2' });
    expect((await mias('ana'))[0].respuesta).toBe('voy');
    expect((await avisos('convocatoria-cambiada', 1))[0].mensaje).toContain('sigue igual');
  });

  it('cancelarlo la cierra sin perderla, y guardar el partido alcanza para enterarse', async () => {
    await enviada();
    const doc = await M.Partido.findById(partido);
    doc.estado = 'cancelado';
    await doc.save();
    expect((await avisos('convocatoria-cambiada', 1))[0].titulo).toBe('Partido cancelado');
    expect((await M.Convocatoria.findOne().lean())).toMatchObject({ estado: 'cerrada' });
    expect((await responder('ana', 'no_voy')).status).toBe(409);
  });
});

describe('alineación', () => {
  it('en un amistoso pasan los que van y los confirmados, sin repetir a nadie', async () => {
    await guardar([j.ana, j.bea, j.fer]);
    await enviar();
    await responder('ana', 'voy');
    const pasar = () => pedir('post', '/convocatorias/alineacion', 'dt', { ...clave(), confirmados: [String(j.fer)] });
    expect((await pasar()).body).toMatchObject({ agregados: 2, yaEstaban: 0 });
    expect((await pasar()).body).toMatchObject({ agregados: 0, yaEstaban: 2 });
    expect(await M.JugadorPartido.countDocuments()).toBe(2);
  });

  it('la sugerencia aparece recién cerca del partido, sólo con los que van y sólo a quien la carga', async () => {
    await guardar([j.ana, j.bea], [j.caro]);
    await enviar();
    await responder('ana', 'voy');
    const pedirla = (u) => pedir('get', `/convocatorias/sugerencia?partido=${partido}`, u);
    expect((await pedirla('jefa')).body).toEqual({ equipos: [] });
    const cerca = new Date(Date.now() + 5 * HORA);
    await cambiarPartido({ fecha: cerca });
    expect((await pedirla('jefa')).body.equipos[0].jugadores.map((x) => x.jugador)).toEqual(['ana']);
    expect((await pedirla('otra')).status).toBe(403);
    await cambiarPartido({ competencia: new mongoose.Types.ObjectId() });
    expect((await pedir('post', '/convocatorias/alineacion', 'dt', clave())).status).toBe(403);
  });
});

describe('rival', () => {
  const jugado = async (estadoPublicacion, hits) => {
    const p = (await M.Partido.collection.insertOne({
      equipoLocal: rival, equipoVisitante: equipo, modalidad: 'Foam', categoria: 'Libre', estado: 'finalizado',
      fecha: new Date(Date.now() - 48 * HORA), marcadorLocal: 5, marcadorVisitante: 3, creadoPor: 'x',
    })).insertedId;
    const jugador = (await M.Jugador.collection.insertOne({ nombre: `rival-${estadoPublicacion}` })).insertedId;
    const jp = (await M.JugadorPartido.collection.insertOne({ partido: p, jugador, equipo: rival })).insertedId;
    await M.Manual.collection.insertOne({ jugadorPartido: jp, throws: 20, hits, estadoPublicacion });
  };

  it('usa sólo lo público y cuenta cada lado como corresponde', async () => {
    await jugado('publica', 8);
    await jugado('organizacion', 15);
    const { rival: r } = await ver();
    expect(r.destacados.map((d) => [d.jugador, d.efectividad, d.partidos])).toEqual([['rival-publica', 0.4, 1]]);
    expect(r.forma[0].resultado).toBe('ganado');
    expect(r.historial[0].resultado).toBe('perdido');
  });

  it('el jugador lo ve sólo si el DT lo comparte, y nunca las notas', async () => {
    await pedir('put', '/estrategia/rival', 'dt', { equipo: String(equipo), rival: String(rival), jugadorPeligroso: 'La 7', estilo: 'posesion' });
    expect((await ver()).rival.notas).toMatchObject({ jugadorPeligroso: 'La 7', estilo: 'posesion' });
    await guardar([j.ana]);
    await enviar();
    const { _id } = await M.Convocatoria.findOne().lean();
    const pedirlo = () => pedir('get', `/convocatorias/${_id}/rival`, 'ana');
    expect((await pedirlo()).status).toBe(403);
    await guardar([j.ana], [], { compartirRival: true });
    const r = await pedirlo();
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain('La 7');
  });
});

describe('estrategia', () => {
  it('una sesión lleva ejercicios del equipo, y el jugador no los ve', async () => {
    const crear = (e) => pedir('post', '/estrategia/ejercicios', 'dt', { equipo: String(equipo), nombre: 'Catch en pareja', objetivo: 'atrape', ...e });
    const { body: ej } = await crear();
    expect((await crear({ objetivo: 'nada' })).status).toBe(400);
    const ajeno = await M.Ejercicio.create({ equipo: rival, nombre: 'Ajeno', creadoPor: 'otra' });
    const s = await M.Entrenamiento.create({ equipo, fecha: new Date(), creadoPor: 'dt' });
    const planear = (id) => pedir('put', `/entrenamientos/${s._id}`, 'dt', { ejercicios: [{ ejercicio: String(id), minutos: 15 }] });
    expect((await planear(ajeno._id)).status).toBe(400);
    expect((await planear(ej._id)).status).toBe(200);
    expect((await pedir('get', `/entrenamientos/${s._id}`, 'dt')).body.ejercicios).toHaveLength(1);
    expect((await pedir('get', `/entrenamientos/${s._id}`, 'ana')).body.ejercicios).toBeUndefined();
    expect((await pedir('put', `/estrategia/ejercicios/${ajeno._id}`, 'dt', { nombre: 'x' })).status).toBe(403);
  });

  it('una formación lleva seis del plantel y arranca sin historial', async () => {
    const crear = (ids) => pedir('post', '/estrategia/formaciones', 'dt', { equipo: String(equipo), nombre: 'Apertura', jugadores: ids.map(String) });
    expect((await crear(Object.values(j).slice(0, 5))).status).toBe(400);
    expect((await crear(Object.values(j))).status).toBe(201);
    const { body } = await pedir('get', `/estrategia/formaciones?equipo=${equipo}`, 'video');
    expect(body.formaciones[0]).toMatchObject({ nombre: 'Apertura', historial: { sets: 0, ganados: 0 } });
    expect((await pedir('get', `/estrategia/formaciones?equipo=${equipo}`, 'ana')).status).toBe(403);
  });

  it('el historial cuenta los sets donde estuvieron todos', () => {
    const f = (numeroSet, resultadoSet, ids) => ids.map((jugadorId) => ({ partidoId: 'p', numeroSet, resultadoSet, jugadorId }));
    const filas = [...f(1, 'ganado', ['a', 'b', 'c']), ...f(2, 'perdido', ['a', 'b']), ...f(3, 'ganado', ['a']), ...f(4, 'sin definir', ['a', 'b']), ...f(null, 'ganado', ['a', 'b'])];
    expect(historialDeFormacion(['a', 'b'], filas)).toEqual({ sets: 2, ganados: 1 });
  });
});
