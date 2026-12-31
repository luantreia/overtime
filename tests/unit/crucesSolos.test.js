import { afterAll, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, _res, next) => { req.user = { uid: 'jefa', id: 'jefa', rol: 'lector' }; next(); },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
const M = {};
let mongo, app, temporada, liga, playoff, equipos, pts;

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  for (const [k, v] of Object.entries({
    Org: 'Organizacion', Competencia: 'Competencia/Competencia', Temporada: 'Competencia/Temporada', Fase: 'Competencia/Fase',
    Equipo: 'Equipo/Equipo', PT: 'Equipo/ParticipacionTemporada', PF: 'Equipo/ParticipacionFase', EP: 'Equipo/EquipoPartido', Partido: 'Partido/Partido',
  })) M[k] = await cargar(`models/${v}.js`);
  await Promise.all(Object.values(M).map((m) => m.syncIndexes()));
  app = express();
  app.use(express.json());
  app.use('/fases', await cargar('routes/Competencias/fases.js'));
  jest.spyOn(console, 'log').mockImplementation(() => {});
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

const crearFase = (datos) => M.Fase.create({ temporada: temporada._id, orden: 0, creadoPor: 'jefa', ...datos });
const inscribir = (fase, indices, extra = () => ({})) =>
  M.PF.create(indices.map((i) => ({ participacionTemporada: pts[i]._id, fase: fase._id, ...extra(i) })));
/** Puntos de cada equipo en la fase: `{ A: 9, B: 6 }`. */
const puntuar = async (fase, puntos) => {
  for (const [n, p] of Object.entries(puntos)) {
    const i = equipos.findIndex((e) => e.nombre === n);
    await M.PF.updateOne({ fase: fase._id, participacionTemporada: pts[i]._id }, { puntos: p, partidosJugados: 3 });
  }
};
const cerrar = async (fase = liga) => {
  const r = await request(app).post(`/fases/${fase._id}/finalizar`).send({});
  expect(r.status).toBe(200);
  return r.body.detalles.cruces;
};
const reabrir = (fase = liga) => request(app).put(`/fases/${fase._id}`).send({ estado: 'en_curso' }).expect(200);
const nombre = (id) => equipos.find((e) => String(e._id) === String(id))?.nombre ?? null;
const partidosDe = (fase = playoff) => M.Partido.find({ fase: fase._id }).sort('ronda posicionBracket').lean();
const semis = async (fase) => (await partidosDe(fase)).filter((p) => p.etapa === 'semifinal')
  .map((p) => `${nombre(p.equipoLocal)}-${nombre(p.equipoVisitante)}`);

beforeEach(async () => {
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  const org = await M.Org.create({ nombre: 'Org', creadoPor: 'jefa', administradores: ['jefa'] });
  const competencia = await M.Competencia.create({
    nombre: 'Liga', organizacion: org._id, modalidad: 'Foam', categoria: 'Mixto', tipo: 'liga', fechaInicio: new Date(), creadoPor: 'jefa', administradores: ['jefa'],
  });
  temporada = await M.Temporada.create({ competencia: competencia._id, nombre: '2027', creadoPor: 'jefa' });
  equipos = await M.Equipo.create([...'ABCDEF'].map((n) => ({ nombre: n, creadoPor: 'dt' })), { ordered: true });
  pts = await M.PT.create(equipos.map((e) => ({ equipo: e._id, temporada: temporada._id, creadoPor: 'jefa' })), { ordered: true });
  playoff = await crearFase({ nombre: 'Playoffs', tipo: 'playoff', orden: 1 });
  liga = await crearFase({ nombre: 'Liga', tipo: 'liga', configuracion: { progresion: { clasificanDirecto: 4, destinoGanadores: playoff._id } } });
  await inscribir(liga, [0, 1, 2, 3, 4, 5]);
  await puntuar(liga, { A: 15, B: 12, C: 9, D: 6, E: 3, F: 0 });
});

it('al cerrar la liga arma los cruces: 1.º con 4.º y 2.º con 3.º', async () => {
  expect(await cerrar()).toMatchObject([{ nombre: 'Playoffs', estado: 'armados', partidos: 3, nuevos: 4, aviso: null }]);
  expect(await semis()).toEqual(['A-D', 'B-C']);
  expect((await partidosDe()).every((p) => p.fechaConfirmada === false && p.estado === 'programado')).toBe(true);

  // Cerrarla dos veces no los duplica.
  expect(await cerrar()).toMatchObject([{ estado: 'estaban', aviso: null }]);
  expect(await partidosDe()).toHaveLength(3);
});

it('ponerle día a un partido lo confirma; si empieza sin día, es ahora', async () => {
  await cerrar();
  const [a, b, final] = await M.Partido.find({ fase: playoff._id }).sort('ronda posicionBracket');
  a.fecha = new Date('2027-08-01T18:00:00Z'); await a.save();
  expect(a.fechaConfirmada).toBe(true);
  final.cancha = null; final.etapa = 'final'; await final.save();
  expect(final.fechaConfirmada).toBe(false);
  b.estado = 'en_juego'; await b.save();
  expect([b.fechaConfirmada, Math.abs(b.fecha - Date.now()) < 5000]).toEqual([true, true]);
});

it('si se corrige y cambia quién pasa, actualiza los cruces sin perder la fecha', async () => {
  await cerrar();
  const fecha = new Date('2027-08-01T18:00:00Z');
  await M.Partido.collection.updateMany({ fase: playoff._id }, { $set: { fecha, fechaConfirmada: true } });
  const ids = (await partidosDe()).map((p) => String(p._id));

  await reabrir();
  await puntuar(liga, { D: 2, E: 13 }); // A, E, B, C
  expect(await cerrar()).toMatchObject([{ estado: 'actualizados', aviso: null }]);
  expect(await semis()).toEqual(['A-C', 'E-B']);

  const despues = await partidosDe();
  expect(despues.map((p) => String(p._id))).toEqual(ids);
  expect(despues.every((p) => p.fechaConfirmada && +p.fecha === +fecha)).toBe(true);
  expect(despues[0].nombrePartido).toMatch(/A vs C/);
  for (const p of despues.slice(0, 2)) {
    const filas = await M.PF.find({ _id: { $in: [p.participacionFaseLocal, p.participacionFaseVisitante] } }).lean();
    expect(filas).toHaveLength(2);
    expect((await M.EP.find({ partido: p._id }).lean()).map((e) => String(e.equipo)).sort())
      .toEqual([p.equipoLocal, p.equipoVisitante].map(String).sort());
  }
  expect((await M.PF.find({ fase: playoff._id }).sort('seed').lean()).map((f) => pts.findIndex((p) => p._id.equals(f.participacionTemporada)))).toEqual([0, 4, 1, 2]);
});

it('si los playoffs ya empezaron no los toca, ni al cerrarla otra vez', async () => {
  await cerrar();
  await M.Partido.collection.updateOne({ fase: playoff._id, etapa: 'semifinal' }, { $set: { estado: 'finalizado' } });
  await reabrir();
  await puntuar(liga, { D: 0, E: 13 });
  for (let i = 0; i < 2; i++) expect((await cerrar())[0].aviso).toMatch(/ya empezó/);
  expect(await semis()).toEqual(['A-D', 'B-C']);
  expect(await M.PF.countDocuments({ fase: playoff._id })).toBe(4);
});

it('una liga cerrada antes de este cambio también se corrige al reabrirla', async () => {
  await cerrar();
  await M.Fase.collection.updateOne({ _id: liga._id }, { $unset: { pasaron: 1 } });
  await reabrir();
  await puntuar(liga, { D: 2, E: 5 });
  await cerrar();
  expect(await semis()).toEqual(['A-E', 'B-C']);
});

it('con un empate total en el último lugar no elige por su cuenta', async () => {
  await puntuar(liga, { D: 3 });
  const [r] = await cerrar();
  expect([r.estado, r.aviso]).toEqual(['pendiente', expect.stringMatching(/4\.º y el 5\.º terminaron empatados/)]);
  expect(await partidosDe()).toHaveLength(0);
});

it('espera a que cierren todas las que llevan al playoff, y si se ordena a mano no los arma', async () => {
  await M.Fase.updateOne({ _id: liga._id }, { 'configuracion.progresion.clasificanDirecto': 2 });
  const otra = await crearFase({ nombre: 'Zona 2', tipo: 'liga', configuracion: { progresion: { clasificanDirecto: 2, destinoGanadores: playoff._id } } });
  await M.PF.deleteMany({ fase: liga._id, participacionTemporada: { $in: pts.slice(3).map((p) => p._id) } });
  await inscribir(otra, [3, 4, 5]);
  await puntuar(otra, { D: 6, E: 3, F: 0 });
  expect((await cerrar())[0].aviso).toMatch(/también cierres Zona 2/);
  expect((await cerrar(otra))[0].estado).toBe('armados');
  expect(await semis()).toEqual(['A-E', 'B-D']);

  const aMano = await crearFase({ nombre: 'Copa', tipo: 'playoff', orden: 2 });
  await M.Fase.updateOne({ _id: liga._id }, { 'configuracion.progresion.destinoGanadores': aMano._id, 'configuracion.progresion.estrategiaSembrado': 'manual', $unset: { pasaron: 1 } });
  expect((await cerrar())[0].aviso).toMatch(/a mano/);
});

it('por grupos cruza primeros con segundos del otro, y los demás van a su copa', async () => {
  const plata = await crearFase({ nombre: 'Copa de Plata', tipo: 'playoff', orden: 2 });
  const grupos = await crearFase({
    nombre: 'Grupos', tipo: 'grupo', numeroClasificados: 2,
    configuracion: { progresion: { clasificanDirecto: 2, destinoGanadores: playoff._id, destinoPerdedores: plata._id } },
  });
  await M.Fase.deleteOne({ _id: liga._id });
  await inscribir(grupos, [0, 1, 2, 3, 4, 5], (i) => ({ grupo: i < 3 ? '1' : '2' }));
  await puntuar(grupos, { A: 6, B: 3, C: 0, D: 6, E: 3, F: 0 });
  expect((await cerrar(grupos)).map((c) => [c.nombre, c.estado, c.partidos])).toEqual([['Playoffs', 'armados', 3], ['Copa de Plata', 'armados', 1]]);
  expect(await semis()).toEqual(['A-E', 'D-B']);
});

it('no escribe en la fase de otra temporada', async () => {
  const ajena = await M.Fase.create({ temporada: new mongoose.Types.ObjectId(), nombre: 'Ajena', tipo: 'playoff', orden: 0, creadoPor: 'otra' });
  await M.Fase.updateOne({ _id: liga._id }, { 'configuracion.progresion.destinoGanadores': ajena._id });
  expect(await cerrar()).toEqual([]);
  expect(await M.PF.countDocuments({ fase: ajena._id })).toBe(0);
});
