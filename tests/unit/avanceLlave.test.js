import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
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
let app, mongo, fase, equipos, crearFixture;

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  const rutas = {
    Org: 'Organizacion', Competencia: 'Competencia/Competencia', Temporada: 'Competencia/Temporada', Fase: 'Competencia/Fase',
    Equipo: 'Equipo/Equipo', PT: 'Equipo/ParticipacionTemporada', PF: 'Equipo/ParticipacionFase', EP: 'Equipo/EquipoPartido',
    Partido: 'Partido/Partido', JP: 'Jugador/JugadorPartido', Conv: 'Equipo/Convocatoria', Set: 'Partido/SetPartido', Sede: 'Sede/Sede',
  };
  for (const [k, v] of Object.entries(rutas)) M[k] = await cargar(`models/${v}.js`);
  ({ crearFixture } = await import('../../src/services/fixtureService.js'));
  app = express();
  app.use(express.json());
  app.use('/partidos', await cargar('routes/partidos.js'));
  await Promise.all(Object.values(M).map((m) => m.syncIndexes()));
  jest.spyOn(console, 'log').mockImplementation(() => {});
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });
beforeEach(async () => { await Promise.all(Object.values(M).map((m) => m.deleteMany({}))); });

/** Arma un playoff de n equipos (E1 es el mejor sembrado) con su fixture. */
async function armar(n, playoff = {}) {
  const org = await M.Org.create({ nombre: 'Org', creadoPor: 'jefa', administradores: ['jefa'] });
  const competencia = await M.Competencia.create({
    nombre: 'Copa', organizacion: org._id, modalidad: 'Foam', categoria: 'Mixto', tipo: 'torneo', fechaInicio: new Date(), creadoPor: 'jefa', administradores: ['jefa'],
  });
  const temporada = await M.Temporada.create({ competencia: competencia._id, nombre: '2027', fechaInicio: new Date(), creadoPor: 'jefa' });
  fase = await M.Fase.create({ temporada: temporada._id, nombre: 'Playoffs', tipo: 'playoff', orden: 0, creadoPor: 'jefa', configuracion: { playoff } });
  equipos = await M.Equipo.create(Array.from({ length: n }, (_, i) => ({ nombre: `E${i + 1}`, creadoPor: 'dt' })));
  const pts = await M.PT.create(equipos.map((e) => ({ equipo: e._id, temporada: temporada._id, creadoPor: 'jefa' })));
  await M.PF.create(pts.map((pt, i) => ({ participacionTemporada: pt._id, fase: fase._id, seed: i + 1 })));
  return crearFixture({ fase, competencia, temporadaId: temporada._id, uid: 'jefa' });
}
const nombre = (id) => equipos.find((e) => String(e._id) === String(id))?.nombre ?? null;
const cruce = (p) => [nombre(p.equipoLocal), nombre(p.equipoVisitante)];
const buscar = (etapa) => M.Partido.find({ fase: fase._id, etapa }).sort('posicionBracket').lean();
const cargarResultado = (p, marcadorLocal, marcadorVisitante, extra = {}) =>
  request(app).put(`/partidos/${p._id}`).send({ marcadorLocal, marcadorVisitante, estado: 'finalizado', marcadorModificadoManualmente: true, ...extra });
/** Los EquipoPartido tienen que decir siempre lo mismo que el partido. */
const verificarLados = async () => {
  for (const p of await M.Partido.find({ fase: fase._id }).lean()) {
    const eps = await M.EP.find({ partido: p._id }).lean();
    const lado = (esLocal) => nombre(eps.find((e) => e.esLocal === esLocal)?.equipo);
    expect([lado(true), lado(false)]).toEqual(cruce(p));
    expect(eps).toHaveLength(cruce(p).filter(Boolean).length);
  }
};

describe('el campeón sale solo', () => {
  const estado = async () => {
    const t = await M.Temporada.findById(fase.temporada).lean();
    return [nombre(t.ganador), t.estado];
  };
  const jugarHastaLaFinal = async () => {
    for (const s of await buscar('semifinal')) await cargarResultado(s, 3, 0);
    return (await buscar('final'))[0];
  };

  it('gana la final, y si se corrige el resultado cambia', async () => {
    await armar(4, { tercerPuesto: true });
    expect(await estado()).toEqual([null, 'en_creacion']);
    const final = await jugarHastaLaFinal();
    expect(await estado()).toEqual([null, 'en_curso']);
    expect((await cargarResultado(final, 2, 2)).body.avisoLlave).toMatch(/final terminó empatada/);
    expect((await estado())[0]).toBeNull();
    await cargarResultado(final, 3, 1);
    expect((await estado())[0]).toBe('E1');
    await cargarResultado(final, 1, 3);
    expect((await estado())[0]).toBe('E2');
  });

  it('respeta al que puso la organización y no corona la copa de consuelo', async () => {
    await armar(4);
    await M.Temporada.updateOne({ _id: fase.temporada }, { ganador: equipos[3]._id });
    await cargarResultado(await jugarHastaLaFinal(), 3, 1);
    expect((await estado())[0]).toBe('E4');

    await armar(4);
    await M.Fase.create({ temporada: fase.temporada, nombre: 'Liga', tipo: 'liga', orden: 0, creadoPor: 'jefa', configuracion: { progresion: { destinoPerdedores: fase._id } } });
    await cargarResultado(await jugarHastaLaFinal(), 3, 1);
    expect((await estado())[0]).toBeNull();
  });

  it('en doble eliminación espera al desempate', async () => {
    await armar(4, { formato: 'doble_eliminacion' });
    for (let i = 0; i < 6; i += 1) {
      const p = await M.Partido.findOne({ fase: fase._id, llave: { $ne: 'gran_final' }, estado: 'programado', equipoLocal: { $ne: null }, equipoVisitante: { $ne: null } }).lean();
      if (p) await cargarResultado(p, 3, 0);
    }
    const gran = (ronda) => M.Partido.findOne({ fase: fase._id, llave: 'gran_final', ronda }).lean();
    const primera = await gran(1);
    await cargarResultado(primera, 3, 0);
    expect((await estado())[0]).toBe(nombre(primera.equipoLocal));
    await cargarResultado(primera, 0, 3);
    expect((await estado())[0]).toBeNull();
    await cargarResultado(await gran(2), 0, 3);
    expect((await estado())[0]).toBe(nombre(primera.equipoVisitante));
  });
});

describe('eliminación simple', () => {
  it('arma la llave entera y el ganador pasa solo hasta la final, con tercer puesto', async () => {
    expect(await armar(8, { tercerPuesto: true })).toBe(8);
    const cuartos = await buscar('cuartos');
    expect(cuartos.map(cruce)).toEqual([['E1', 'E8'], ['E4', 'E5'], ['E2', 'E7'], ['E3', 'E6']]);

    // La final ya existe: se le puede poner día antes de saber quién la juega.
    const [final] = await buscar('final');
    const dia = new Date('2027-09-05T18:00:00Z');
    await request(app).put(`/partidos/${final._id}`).send({ fecha: dia, fechaConfirmada: true }).expect(200);

    for (const p of cuartos) expect((await cargarResultado(p, 3, 1)).status).toBe(200);
    const semis = await buscar('semifinal');
    expect(semis.map(cruce)).toEqual([['E1', 'E4'], ['E2', 'E3']]);
    expect(semis[0].nombrePartido).toContain('E1 vs E4');
    expect(semis[0].participacionFaseLocal).toBeTruthy();

    // Las dos semifinales terminan a la vez.
    await Promise.all([cargarResultado(semis[0], 0, 2), cargarResultado(semis[1], 5, 4)]);
    const [f] = await buscar('final');
    expect(cruce(f)).toEqual(['E4', 'E2']);
    expect(f.nombrePartido).toContain('E4 vs E2');
    expect([f.fecha, f.fechaConfirmada]).toEqual([dia, true]);
    expect(cruce((await buscar('tercer_puesto'))[0])).toEqual(['E1', 'E3']);
    await verificarLados();
  });

  it.each([2, 3, 5, 7])('con %i equipos se juegan n-1 partidos, nadie juega contra nadie y gana el mejor', async (n) => {
    expect(await armar(n)).toBe(n - 1);
    for (let i = 0; i < n - 1; i++) {
      const p = await M.Partido.findOne({ fase: fase._id, estado: 'programado', equipoLocal: { $ne: null }, equipoVisitante: { $ne: null } });
      expect(p).toBeTruthy();
      const num = (id) => Number(nombre(id).slice(1));
      p.set({ estado: 'finalizado', marcadorLocal: num(p.equipoLocal) < num(p.equipoVisitante) ? 2 : 1, marcadorVisitante: num(p.equipoLocal) < num(p.equipoVisitante) ? 1 : 2 });
      await p.save();
    }
    expect(await M.Partido.countDocuments({ fase: fase._id, estado: { $ne: 'finalizado' } })).toBe(0);
    const [final] = await buscar('final');
    expect(cruce(final).sort()).toEqual(['E1', 'E2']);
    await verificarLados();
  });

  it('un empate no avanza y lo avisa; al corregirlo, avanza', async () => {
    await armar(4);
    const [semi] = await buscar('semifinal');
    const r = await cargarResultado(semi, 2, 2);
    expect(r.body.avisoLlave).toMatch(/empatado/);
    expect(cruce((await buscar('final'))[0])).toEqual([null, null]);
    expect((await cargarResultado(semi, 3, 2)).body.avisoLlave).toBeUndefined();
    expect(cruce((await buscar('final'))[0])).toEqual(['E1', null]);
  });

  it('corregir quién ganó cambia al que pasó, con sus convocados', async () => {
    await armar(4, { tercerPuesto: true });
    const [semi, otra] = await buscar('semifinal');
    await cargarResultado(semi, 3, 0);
    await cargarResultado(otra, 3, 0);
    const [final] = await buscar('final');
    const base = { partido: final._id, equipo: semi.equipoLocal, creadoPor: 'dt' };
    await M.JP.collection.insertOne({ ...base, jugador: new mongoose.Types.ObjectId() });
    await M.JP.collection.insertOne({ ...base, equipo: otra.equipoLocal, jugador: new mongoose.Types.ObjectId() });

    await cargarResultado(semi, 0, 3);
    const [f] = await buscar('final');
    expect(cruce(f)).toEqual(['E4', 'E2']);
    expect(f.nombrePartido).toContain('E4 vs E2');
    expect(cruce((await buscar('tercer_puesto'))[0])).toEqual(['E1', 'E3']);
    expect((await M.JP.find({ partido: final._id }).lean()).map((j) => nombre(j.equipo))).toEqual(['E2']);
    await verificarLados();
  });

  it('si la final ya empezó no la toca y lo avisa', async () => {
    await armar(4);
    const [semi, otra] = await buscar('semifinal');
    await cargarResultado(semi, 3, 0);
    await cargarResultado(otra, 3, 0);
    await M.Partido.updateOne({ _id: (await buscar('final'))[0]._id }, { estado: 'en_juego' });
    expect((await cargarResultado(semi, 0, 3)).body.avisoLlave).toMatch(/ya empezó/);
    expect(cruce((await buscar('final'))[0])).toEqual(['E1', 'E2']);
  });

  it('respeta al equipo que la organización puso a mano, y el orden cambiado en pantalla', async () => {
    await armar(8);
    const semis = await buscar('semifinal');
    // Se reordenan las semifinales y se pone a E8 a mano en la que alimenta el primer cruce.
    await M.Partido.updateOne({ _id: semis[0]._id }, { posicionBracket: 1, equipoLocal: equipos[7]._id });
    await M.Partido.updateOne({ _id: semis[1]._id }, { posicionBracket: 0 });
    const cuartos = await buscar('cuartos');
    await cargarResultado(cuartos[1], 3, 0);
    await cargarResultado(cuartos[0], 3, 0);
    await cargarResultado(cuartos[2], 3, 0);
    // E8 es el otro equipo de ese cruce, así que ahí sí manda el resultado.
    expect(cruce(await M.Partido.findById(semis[0]._id).lean())).toEqual(['E1', 'E4']);
    expect(cruce(await M.Partido.findById(semis[1]._id).lean())).toEqual(['E2', null]);

    // E5 no jugó ese cuarto: lo puso la organización, y no se pisa.
    await M.Partido.updateOne({ _id: semis[1]._id }, { equipoVisitante: equipos[4]._id });
    await cargarResultado(cuartos[3], 3, 0);
    expect(cruce(await M.Partido.findById(semis[1]._id).lean())).toEqual(['E2', 'E5']);
  });

  it('a ida y vuelta no decide con un solo partido', async () => {
    await armar(4, { idaYVuelta: true });
    await cargarResultado((await buscar('semifinal'))[0], 3, 0);
    expect(cruce((await buscar('final'))[0])).toEqual([null, null]);
  });

  it('los sets también definen quién pasa', async () => {
    await armar(4);
    const [semi] = await buscar('semifinal');
    for (const [numeroSet, ganadorSet] of [[1, 'visitante'], [2, 'visitante'], [3, 'local']]) {
      await M.Set.collection.insertOne({ partido: semi._id, numeroSet, ganadorSet, estadoSet: 'finalizado' });
    }
    await request(app).put(`/partidos/${semi._id}`).send({ estado: 'finalizado', marcadorModificadoManualmente: false }).expect(200);
    expect(cruce((await buscar('final'))[0])).toEqual(['E4', null]);
  });
});

describe('lo que no es una llave generada', () => {
  it('un playoff cargado a mano, como los de temporadas anteriores, queda como estaba', async () => {
    await armar(4);
    await M.Partido.updateMany({ fase: fase._id }, { $set: { llave: null, ronda: null, avanzaGanadorA: null, avanzaPerdedorA: null } });
    const r = await cargarResultado((await buscar('semifinal'))[0], 2, 2);
    expect(r.body.avisoLlave).toBeUndefined();
    await cargarResultado((await buscar('semifinal'))[1], 3, 0);
    expect(cruce((await buscar('final'))[0])).toEqual([null, null]);
  });

  it('nadie puede crear un partido que escriba en la llave de otro', async () => {
    await armar(4);
    const [final] = await buscar('final');
    const enlace = { llave: 'ganadores', ronda: 2, posicion: 0, slot: 'local', partido: String(final._id) };
    const r = await request(app).post('/partidos').send({
      equipoLocal: equipos[0]._id, equipoVisitante: equipos[1]._id, modalidad: 'Foam', categoria: 'Mixto', fecha: new Date(), llave: 'ganadores', avanzaGanadorA: enlace,
    });
    expect(r.status).toBe(201);
    expect([r.body.llave, r.body.avanzaGanadorA]).toEqual([null, null]);
  });
});

describe('doble eliminación', () => {
  /** Juega todo lo que tenga los dos equipos; `gana` decide. Devuelve las derrotas de cada uno. */
  const jugarTodo = async (gana) => {
    const derrotas = Object.fromEntries(equipos.map((e) => [e.nombre, 0]));
    for (let i = 0; i < 80; i++) {
      const p = await M.Partido.findOne({ fase: fase._id, estado: 'programado', equipoLocal: { $ne: null }, equipoVisitante: { $ne: null } });
      if (!p) break;
      const [l, v] = cruce(p);
      const ganaLocal = gana(l, v, p);
      derrotas[ganaLocal ? v : l] += 1;
      p.set({ estado: 'finalizado', marcadorLocal: ganaLocal ? 2 : 0, marcadorVisitante: ganaLocal ? 0 : 2 });
      await p.save();
    }
    return derrotas;
  };
  const num = (e) => Number(e.slice(1));

  it.each([2, 3, 5, 6])('con %i equipos se juega completa: todos caen con 2 derrotas y no queda nada colgado', async (n) => {
    expect(await armar(n, { formato: 'doble_eliminacion' })).toBe(2 * n - 2);
    const derrotas = await jugarTodo((l, v) => num(l) < num(v));
    expect(derrotas.E1).toBe(0);
    expect(Object.entries(derrotas).filter(([e, d]) => e !== 'E1' && d !== 2)).toEqual([]);
    expect(await M.Partido.countDocuments({ fase: fase._id, estado: 'programado' })).toBe(0);
    expect((await M.Partido.findOne({ fase: fase._id, condicional: true })).estado).toBe('cancelado');
    await verificarLados();
  });

  it('si gana el que venía de perdedores se juega la segunda final, y una corrección la vuelve a cancelar', async () => {
    await armar(4, { formato: 'doble_eliminacion' });
    await jugarTodo((l, v, p) => (p.llave === 'gran_final' ? false : num(l) < num(v)));
    const [primera, segunda] = await M.Partido.find({ fase: fase._id, llave: 'gran_final' }).sort('ronda').lean();
    expect(cruce(segunda)).toEqual(cruce(primera));
    expect(segunda.estado).toBe('finalizado');

    await M.Partido.updateOne({ _id: segunda._id }, { estado: 'programado' });
    await cargarResultado(primera, 3, 0);
    expect((await M.Partido.findById(segunda._id)).estado).toBe('cancelado');
    await cargarResultado(primera, 0, 3);
    expect((await M.Partido.findById(segunda._id)).estado).toBe('programado');
  });
});
