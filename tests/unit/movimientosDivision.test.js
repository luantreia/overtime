import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { REGLAS_POR_DEFECTO, calcularMovimientos, exigirQueEntren, leerReglas } from '../../src/utils/movimientosDivision.js';

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
  default: (req, res, next) => {
    if (!req.headers.authorization) return res.status(401).json({});
    req.user = { uid: req.headers.authorization, rol: 'lector' };
    return next();
  },
}));
jest.unstable_mockModule('../../src/middleware/cargarRolDesdeBD.js', () => ({ cargarRolDesdeBD: (_q, _s, next) => next() }));

const tabla = (divisiones) => Object.entries(divisiones).flatMap(([division, equipos]) => equipos.map((equipo, i) => ({ equipo, division, posicion: i + 1 })));
const promo = (local, marcadorLocal, marcadorVisitante, visitante) => ({ local, visitante, marcadorLocal, marcadorVisitante, jugado: true });
const con = (reglas) => ({ ...REGLAS_POR_DEFECTO, ...reglas });
const en = (r, division) => r.equipos.filter((e) => e.a === division).map((e) => e.equipo).sort();

// Apertura → Clausura de la Liga Mixta de Buenos Aires. Lo esperado es la A que se jugó de verdad.
describe('cambios reales de la Mixta', () => {
  it('Foam 2026: un descenso y dos ascensos, A pasa de 5 a 6', () => {
    const r = calcularMovimientos({
      filas: tabla({ A: ['Hydra', 'Panthers', 'Noazar', 'Freestyle', 'Berserk'], B: ['PCH', 'Linces', 'Marvin', 'Lamadrid', 'Hokory', 'Moran', 'Old Blue'] }),
      reglas: con({ ascienden: 2 }), partidos: [promo('Freestyle', 8, 4, 'Marvin')],
    });
    expect(en(r, 'A')).toEqual(['Freestyle', 'Hydra', 'Linces', 'Noazar', 'PCH', 'Panthers']);
    expect(r.divisiones).toEqual([{ nombre: 'A', habia: 5, quedan: 6 }, { nombre: 'B', habia: 7, quedan: 6 }]);
    expect(r.equipos.find((e) => e.equipo === 'Berserk')).toMatchObject({ a: 'B', cambio: 'desciende', motivo: 'Desciende: 5.º de A' });
    expect(r.crucesDistintos).toBe(false);
  });

  it('Cloth 2026: uno, uno y uno', () => {
    const r = calcularMovimientos({
      filas: tabla({ A: ['Panthers', 'Noazar', 'Hydra', 'PCH', 'Freestyle'], B: ['Lamadrid', 'Berserk', 'Moran', 'Marvin', 'Linces', 'Hokory'] }),
      reglas: con(), partidos: [promo('PCH', 20, 8, 'Berserk')],
    });
    expect(en(r, 'A')).toEqual(['Hydra', 'Lamadrid', 'Noazar', 'PCH', 'Panthers']);
  });

  it('Cloth 2025: la baja de Linces ocupa el descenso', () => {
    const r = calcularMovimientos({
      filas: tabla({ A: ['Panthers', 'Hydra', 'Supernova', 'Noazar', 'Linces'], B: ['Cerberus', 'PCH', 'Berserk', 'Freestyle', 'Marvin'] }),
      reglas: con(), partidos: [promo('Noazar', 26, 18, 'PCH')], bajas: ['Linces'],
    });
    expect(en(r, 'A')).toEqual(['Cerberus', 'Hydra', 'Noazar', 'Panthers', 'Supernova']);
    expect(r.lugaresSinCubrir).toEqual([]);
  });

  it('Foam 2025: se baja el anteúltimo, el último juega la promoción y A pasa de 6 a 7', () => {
    const r = calcularMovimientos({
      filas: tabla({ A: ['Panthers', 'Noazar', 'Hydra', 'Berserk', 'Linces', 'Marvin'], B: ['Freestyle', 'Supernova', 'Hokory', 'Cerberus', 'Moran', 'PCH'] }),
      reglas: con({ ascienden: 2 }), partidos: [promo('Marvin', 2, 8, 'Hokory')], bajas: ['Linces'],
    });
    expect(en(r, 'A')).toEqual(['Berserk', 'Freestyle', 'Hokory', 'Hydra', 'Noazar', 'Panthers', 'Supernova']);
    expect(r.crucesDistintos).toBe(false);
  });
});

describe('promoción', () => {
  const filas = tabla({ A: ['a1', 'a2', 'a3', 'a4', 'a5'], B: ['b1', 'b2', 'b3', 'b4', 'b5'] });
  it('sin jugar, los dos quedan a definir', () => {
    const r = calcularMovimientos({ filas, reglas: con() });
    expect(r.promocion).toEqual([{ divisiones: ['A', 'B'], arriba: 'a4', abajo: 'b2', ganador: null, falta: 'jugar' }]);
    expect(r.equipos.filter((e) => e.cambio === 'a_definir').map((e) => e.equipo)).toEqual(['a4', 'b2']);
    expect(r.divisiones.map((d) => d.quedan)).toEqual([5, 5]);
  });
  it('empatada, espera el desempate o se queda el de arriba, según la regla', () => {
    const partidos = [promo('b2', 6, 6, 'a4')];
    expect(calcularMovimientos({ filas, reglas: con(), partidos }).promocion[0]).toMatchObject({ ganador: null, falta: 'desempate' });
    expect(en(calcularMovimientos({ filas, reglas: con({ promocionEmpatada: 'queda_el_de_arriba' }), partidos }), 'A')).toContain('a4');
  });
  it('con dos, el peor de arriba contra el mejor de abajo y el siguiente con el siguiente', () => {
    const r = calcularMovimientos({ filas, reglas: con({ promocion: 2 }) });
    expect(r.promocion.map((c) => [c.arriba, c.abajo])).toEqual([['a4', 'b2'], ['a3', 'b3']]);
  });
  it('si se jugó un cruce distinto al de la tabla, vale lo jugado y lo avisa', () => {
    const r = calcularMovimientos({ filas, reglas: con(), partidos: [promo('a4', 1, 5, 'b3')] });
    expect(r.crucesDistintos).toBe(true);
    expect(en(r, 'A')).toEqual(['a1', 'a2', 'a3', 'b1', 'b3']);
  });
});

describe('bajas', () => {
  const filas = tabla({ A: ['a1', 'a2', 'a3', 'a4', 'a5'], B: ['b1', 'b2', 'b3', 'b4', 'b5'] });
  it('más bajas que descensos: entra el que perdió la promoción, el siguiente de abajo o nadie', () => {
    // Sin a1 ni a2, el último pasa a jugar la promoción y queda un lugar libre.
    const correr = (cubreBaja) => calcularMovimientos({ filas, reglas: con({ cubreBaja }), bajas: ['a1', 'a2'], partidos: [promo('a5', 2, 6, 'b2')] });
    expect(en(correr('perdedor_promocion'), 'A')).toEqual(['a3', 'a4', 'a5', 'b1', 'b2']);
    expect(en(correr('siguiente_de_abajo'), 'A')).toEqual(['a3', 'a4', 'b1', 'b2', 'b3']);
    expect(en(correr('nadie'), 'A')).toEqual(['a3', 'a4', 'b1', 'b2']);
    expect(correr('nadie').lugaresSinCubrir).toEqual([{ division: 'A', lugares: 1, esperaPromocion: false }]);
  });
  it('con la promoción sin jugar, el lugar libre espera', () => {
    const r = calcularMovimientos({ filas, reglas: con(), bajas: ['a1', 'a2'] });
    expect(r.lugaresSinCubrir).toEqual([{ division: 'A', lugares: 1, esperaPromocion: true }]);
  });
  it('con la promoción ya jugada, la baja no salva al que descendía', () => {
    const r = calcularMovimientos({ filas, reglas: con(), bajas: ['a1'], partidos: [promo('a4', 6, 2, 'b2')] });
    expect(r.equipos.find((e) => e.equipo === 'a5').a).toBe('B');
    expect(en(r, 'A')).toEqual(['a2', 'a3', 'a4', 'b1', 'b2']);
  });
  it('si se baja el que había ascendido, su lugar se cubre', () => {
    const r = calcularMovimientos({ filas, reglas: con(), bajas: ['b1'], partidos: [promo('a4', 6, 2, 'b2')] });
    expect(en(r, 'A')).toEqual(['a1', 'a2', 'a3', 'a4', 'b2']);
  });
  it('una baja en la última división no mueve a nadie', () => {
    const sin = calcularMovimientos({ filas, reglas: con({ promocion: 0 }) });
    const r = calcularMovimientos({ filas, reglas: con({ promocion: 0 }), bajas: ['b5'] });
    expect(en(r, 'A')).toEqual(en(sin, 'A'));
  });
});

it('con tres divisiones se aplica entre cada par y una baja de más se cubre en cadena', () => {
  const filas = tabla({ A: ['a1', 'a2', 'a3', 'a4'], B: ['b1', 'b2', 'b3', 'b4'], C: ['c1', 'c2', 'c3', 'c4'] });
  const reglas = con({ promocion: 0 });
  const r = calcularMovimientos({ filas, reglas });
  expect([en(r, 'A'), en(r, 'B'), en(r, 'C')]).toEqual([['a1', 'a2', 'a3', 'b1'], ['a4', 'b2', 'b3', 'c1'], ['b4', 'c2', 'c3', 'c4']]);
  const conBajas = calcularMovimientos({ filas, reglas, bajas: ['a1', 'a2'] });
  expect(conBajas.divisiones.map((d) => d.quedan)).toEqual([4, 4, 2]);
});

it('avisa un empate total sólo si cambia el destino', () => {
  const filas = tabla({ A: ['a1', 'a2', 'a3', 'a4', 'a5'], B: ['b1', 'b2', 'b3'] });
  const r = calcularMovimientos({ filas, reglas: con(), empatados: (x, y) => ['a1a2', 'a4a5'].includes(x.equipo + y.equipo) });
  expect(r.empates).toEqual([{ division: 'A', equipos: ['a4', 'a5'] }]);
});

it('valida las reglas y que alcancen los equipos', () => {
  expect(leerReglas({ ascienden: 2 })).toEqual(con({ ascienden: 2 }));
  expect(() => leerReglas({ ascienden: -1 })).toThrow();
  expect(() => leerReglas({ cubreBaja: 'sorteo' })).toThrow();
  expect(() => exigirQueEntren(con({ descienden: 3, promocion: 2 }), [5, 8])).toThrow();
  expect(() => exigirQueEntren(con({ ascienden: 3, promocion: 1 }), [6, 3])).toThrow();
  expect(() => exigirQueEntren(con(), [5, 6])).not.toThrow();
  expect(() => exigirQueEntren(con(), [])).not.toThrow();
});

describe('rutas', () => {
  const M = {};
  let app, mongo, fase, equipos;
  const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
  const guardar = (body, user = 'jefa') => request(app).put(`/fases/${fase._id}/movimientos`).set('Authorization', user).send(body);

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    M.Competencia = await cargar('models/Competencia/Competencia.js');
    M.Temporada = await cargar('models/Competencia/Temporada.js');
    M.Fase = await cargar('models/Competencia/Fase.js');
    M.Equipo = await cargar('models/Equipo/Equipo.js');
    M.PT = await cargar('models/Equipo/ParticipacionTemporada.js');
    M.PF = await cargar('models/Equipo/ParticipacionFase.js');
    M.Partido = await cargar('models/Partido/Partido.js');
    app = express();
    app.use(express.json());
    app.use('/fases', await cargar('routes/Competencias/fases.js'));
  }, 120000);
  afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });
  beforeEach(async () => {
    await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
    const liga = await M.Competencia.create({ nombre: 'Liga', modalidad: 'Foam', categoria: 'Mixto', tipo: 'liga', organizacion: new mongoose.Types.ObjectId(), fechaInicio: new Date('2026-01-01'), creadoPor: 'jefa', administradores: ['jefa'] });
    const t = await M.Temporada.create({ competencia: liga._id, nombre: '2026', creadoPor: 'jefa' });
    fase = await M.Fase.create({ temporada: t._id, nombre: 'Apertura', tipo: 'liga', orden: 0, creadoPor: 'jefa', administradores: ['jefa'] });
    equipos = await M.Equipo.create(Array.from({ length: 8 }, (_, i) => ({ nombre: `E${i + 1}`, creadoPor: 'x' })));
    const pts = await M.PT.create(equipos.map((e) => ({ equipo: e._id, temporada: t._id, creadoPor: 'jefa' })));
    await M.PF.create(pts.map((pt, i) => ({ participacionTemporada: pt._id, fase: fase._id, division: i < 4 ? 'A' : 'B', puntos: 20 - i })));
    const promocion = await M.Fase.create({ temporada: t._id, nombre: 'Promoción', tipo: 'promocion', orden: 1, creadoPor: 'jefa' });
    await M.Partido.collection.insertOne({ fase: promocion._id, estado: 'finalizado', equipoLocal: equipos[2]._id, equipoVisitante: equipos[5]._id, marcadorLocal: 1, marcadorVisitante: 3 });
  });

  it('sin reglas no calcula; con reglas dice a dónde va cada uno y no escribe posiciones', async () => {
    expect((await request(app).get(`/fases/${fase._id}/movimientos`)).body).toMatchObject({ reglas: null, resultado: null });
    expect((await guardar({})).status).toBe(200);
    const { body } = await request(app).get(`/fases/${fase._id}/movimientos`);
    expect(body.resultado.equipos.filter((e) => e.a === 'A').map((e) => e.nombre)).toEqual(['E1', 'E2', 'E5', 'E6']);
    expect(await M.PF.countDocuments({ posicion: { $ne: null } })).toBe(0);
    expect((await M.Fase.findById(fase._id).lean()).cambiosDeReglas).toEqual([]);
  });

  it('con el torneo empezado pide confirmar, dice a quién afecta y deja registro', async () => {
    await guardar({});
    await M.Partido.collection.insertOne({ fase: fase._id, estado: 'finalizado', equipoLocal: equipos[0]._id, equipoVisitante: equipos[1]._id, marcadorLocal: 2, marcadorVisitante: 1 });
    const r = await guardar({ descienden: 0 });
    expect([r.status, r.body.codigo]).toEqual([409, 'CONFIRMAR']);
    expect(r.body.afectados.map((e) => e.nombre)).toContain('E4');
    expect((await M.Fase.findById(fase._id).lean()).configuracion.movimientos.descienden).toBe(1);
    expect((await guardar({ descienden: 0, confirmar: true })).status).toBe(200);
    const { configuracion, cambiosDeReglas: [cambio] } = await M.Fase.findById(fase._id).lean();
    expect(configuracion.movimientos.descienden).toBe(0);
    expect(cambio).toMatchObject({ por: 'jefa', antes: { descienden: 1 }, despues: { descienden: 0 } });
  });

  it('editar la fase no pisa ni cambia las reglas, y un ajeno no puede tocarlas', async () => {
    await guardar({ ascienden: 2 });
    for (const configuracion of [{ puntuacion: { victoria: 2 } }, { movimientos: { ascienden: 0 } }]) {
      expect((await request(app).put(`/fases/${fase._id}`).set('Authorization', 'jefa').send({ configuracion, 'configuracion.movimientos': null })).status).toBe(200);
      expect((await M.Fase.findById(fase._id).lean()).configuracion.movimientos.ascienden).toBe(2);
    }
    expect((await guardar({ ascienden: 1 }, 'ajeno')).status).toBe(403);
    expect((await guardar({ descienden: 4 })).body.codigo).toBe('NO_ALCANZAN');
  });
});
