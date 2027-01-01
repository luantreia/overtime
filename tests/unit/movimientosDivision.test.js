import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { REGLAS_POR_DEFECTO, calcularMovimientos, exigirQueEntren, leerReglas, textoCambioDeReglas, zonasDeTabla } from '../../src/utils/movimientosDivision.js';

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

describe('texto del cambio de reglas', () => {
  it('sólo nombra lo que cambió', () => {
    expect(textoCambioDeReglas(con({}), con({ ascienden: 2 }))).toBe('Ahora baja 1, suben 2 y hay 1 partido de promoción. Antes: baja 1, sube 1 y hay 1 partido de promoción.');
    expect(textoCambioDeReglas(con({}), con({ cubreBaja: 'nadie' }))).toBe('Si se bajan más equipos de los que descienden, el lugar es para nadie.');
    expect(textoCambioDeReglas(null, con({ descienden: 0, ascienden: 0, promocion: 0 }))).toBe('Al terminar, nadie cambia de división.');
  });
});

describe('zonas de la tabla', () => {
  const filas = tabla({ A: ['a1', 'a2', 'a3', 'a4'], B: ['b1', 'b2', 'b3', 'b4', 'b5'], C: ['c1', 'c2', 'c3'] });
  const zonas = (reglas, fuera = []) => Object.fromEntries(zonasDeTabla({ filas, reglas: con(reglas), fuera: new Set(fuera) }));

  it('la división del medio tiene de los dos lados, y las puntas de uno', () => {
    expect(zonas({})).toEqual({
      a3: 'promocion', a4: 'desciende', b1: 'asciende', b2: 'promocion', b4: 'promocion', b5: 'desciende', c1: 'asciende', c2: 'promocion',
    });
    expect(zonas({ descienden: 0, ascienden: 0, promocion: 0 })).toEqual({});
  });

  it('el que se bajó ocupa el descenso directo y no está en ninguna zona', () => {
    const z = zonas({}, ['a4']);
    expect([z.a4, z.a3, z.a2]).toEqual([undefined, 'promocion', undefined]);
  });
});

describe('rutas', () => {
  const M = {};
  let app, mongo, fase, equipos;
  const cargar = async (ruta) => (await import(`../../src/${ruta}`)).default;
  const guardar = (body, user = 'jefa') => request(app).put(`/fases/${fase._id}/movimientos`).set('Authorization', user).send(body);

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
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
    app.use('/competencias', await cargar('routes/Competencias/competencias.js'));
    app.use('/participaciones', await cargar('routes/Equipos/participacionFase.js'));
    M.Aviso = await cargar('models/Notificacion.js');
    M.EP = await cargar('models/Equipo/EquipoPartido.js');
    await Promise.all(Object.values(M).map((m) => m.createCollection()));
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

  it('avisa a los equipos que siguen, una vez, sólo si el torneo ya empezó y el cambio se confirmó', async () => {
    const avisos = () => M.Aviso.find({ tipo: 'reglas-cambiadas' }).lean();
    const esperar = async (n) => { for (let i = 0; i < 100 && (await avisos()).length < n; i += 1) await new Promise((r) => { setTimeout(r, 20); }); };
    await Promise.all(equipos.map((e, i) => M.Equipo.updateOne({ _id: e._id }, { creadoPor: i === 0 ? 'jefa' : `dt${i + 1}` })));
    await M.PT.updateOne({ equipo: equipos[7]._id }, { estado: 'baja' });
    await guardar({});
    await M.Partido.collection.insertOne({ fase: fase._id, estado: 'finalizado', equipoLocal: equipos[0]._id, equipoVisitante: equipos[1]._id, marcadorLocal: 2, marcadorVisitante: 1 });
    expect((await guardar({ descienden: 0, promocion: 0 })).body.codigo).toBe('CONFIRMAR');
    await new Promise((r) => { setTimeout(r, 150); });
    expect(await avisos()).toEqual([]);

    await guardar({ descienden: 0, promocion: 0, confirmar: true });
    await esperar(6);
    const lista = await avisos();
    // Ni quien hizo el cambio (E1) ni el que se bajó (E8).
    expect(lista.map((a) => a.usuario).sort()).toEqual(['dt2', 'dt3', 'dt4', 'dt5', 'dt6', 'dt7']);
    const de = (u) => lista.find((a) => a.usuario === u);
    expect(de('dt4')).toMatchObject({ titulo: 'Cambiaron las reglas de ascenso: Liga, Apertura', app: 'dt', link: '/competencias' });
    expect(de('dt4').mensaje).toContain('Con la tabla de hoy, E4 iba a B y ahora va a A.');
    expect(de('dt2').mensaje).not.toContain('Con la tabla de hoy');

    await guardar({ descienden: 0, promocion: 0, confirmar: true });
    await new Promise((r) => { setTimeout(r, 150); });
    expect(await avisos()).toHaveLength(6);
  });

  describe('equipos nuevos', () => {
    const clausura = (movimientos) => M.Fase.create({ temporada: fase.temporada, nombre: 'Clausura', tipo: 'liga', orden: 2, creadoPor: 'jefa', configuracion: { movimientos } });
    const jugar = () => M.Partido.collection.insertOne({ fase: fase._id, estado: 'finalizado', equipoLocal: equipos[0]._id, equipoVisitante: equipos[1]._id, marcadorLocal: 2, marcadorVisitante: 1 });
    const nuevo = async () => M.PT.create({ equipo: (await M.Equipo.create({ nombre: 'Nuevo', creadoPor: 'x' }))._id, temporada: fase.temporada, creadoPor: 'jefa' });
    const sumar = (pt, f, extra = {}) => request(app).post('/participaciones').set('Authorization', 'jefa').send({ participacionTemporada: pt._id, fase: f._id, division: 'B', ...extra });

    it('empezado el torneo esperan al siguiente, salvo que la organización confirme', async () => {
      await guardar({});
      await clausura({});
      await jugar();
      const pt = await nuevo();
      const r = await sumar(pt, fase);
      expect([r.status, r.body]).toEqual([409, { codigo: 'CONFIRMAR', error: 'Apertura ya empezó. Los equipos nuevos entran en Clausura.' }]);
      expect(await M.PF.countDocuments({ participacionTemporada: pt._id })).toBe(0);
      expect((await sumar(pt, fase, { confirmar: true })).status).toBe(201);
    });

    it('antes de empezar, o sin reglas, entran sin preguntar', async () => {
      await guardar({});
      expect((await sumar(await nuevo(), fase)).status).toBe(201);
      await jugar();
      await M.Fase.updateOne({ _id: fase._id }, { 'configuracion.movimientos': null });
      expect((await sumar(await nuevo(), fase)).status).toBe(201);
    });

    it('si sólo entran al empezar el año, tampoco entran al Clausura, pero el que ya jugó sí', async () => {
      await guardar({ entranNuevos: 'inicio_de_anio' });
      const c = await clausura({ entranNuevos: 'inicio_de_anio' });
      await jugar();
      expect((await sumar(await nuevo(), c)).body.error).toContain('la próxima edición');
      expect((await sumar(await M.PT.findOne({ equipo: equipos[0]._id }), c)).status).toBe(201);
    });
  });

  it('la tabla pública trae las reglas, las zonas y el cambio de reglas, sin decir quién lo hizo', async () => {
    const verTabla = async () => (await request(app).get(`/fases/${fase._id}/tabla`)).body;
    const marcadas = (t) => Object.fromEntries(t.posiciones.filter((f) => f.zona).map((f) => [f.equipo.nombre, f.zona]));
    expect((await verTabla()).reglas).toBeNull();
    await guardar({});
    // Todavía no se jugó nada: hay reglas pero no zonas.
    let t = await verTabla();
    expect([t.reglas, marcadas(t)]).toEqual([{ descienden: 1, ascienden: 1, promocion: 1, cambio: null }, {}]);

    const pfs = await M.PF.find({ fase: fase._id }).sort({ puntos: -1 });
    await Promise.all(pfs.map((pf, i) => M.PF.updateOne({ _id: pf._id }, { posicion: (i % 4) + 1, partidosJugados: 3 })));
    expect(marcadas(await verTabla())).toEqual({ E3: 'promocion', E4: 'desciende', E5: 'asciende', E6: 'promocion' });

    await M.Partido.collection.insertOne({ fase: fase._id, estado: 'finalizado', equipoLocal: equipos[0]._id, equipoVisitante: equipos[1]._id });
    await guardar({ promocion: 0, confirmar: true });
    t = await verTabla();
    expect(marcadas(t)).toEqual({ E4: 'desciende', E5: 'asciende' });
    expect(t.reglas).toEqual({ descienden: 1, ascienden: 1, promocion: 0, cambio: { en: expect.any(String), antes: { descienden: 1, ascienden: 1, promocion: 1 } } });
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

  describe('un equipo se baja con el torneo empezado', () => {
    const baja = (n, metodo = 'post', body = {}, user = 'jefa') => request(app)[metodo](`/fases/${fase._id}/bajas/${equipos[n - 1]._id}`).set('Authorization', user).send(body);
    const tablaA = async () => Object.fromEntries((await request(app).get(`/fases/${fase._id}/tabla`)).body.posiciones
      .filter((f) => f.division === 'A').map((f) => [f.equipo.nombre, [f.posicion, f.puntos, f.partidosJugados, f.seBajo]]));
    // E1 le ganó a E2 y perdió con E3; le falta E4. E2 le ganó a E3.
    beforeEach(async () => {
      jest.spyOn(console, 'log').mockImplementation(() => {});
      await M.Partido.deleteMany({});
      const par = (l, v, marcadorLocal, marcadorVisitante) => M.Partido.create({
        fase: fase._id, temporada: fase.temporada, modalidad: 'Foam', categoria: 'Mixto', fecha: new Date('2026-03-01'), creadoPor: 'jefa',
        equipoLocal: equipos[l - 1]._id, equipoVisitante: equipos[v - 1]._id,
        ...(marcadorLocal === undefined ? {} : { estado: 'finalizado', marcadorLocal, marcadorVisitante }),
      });
      await par(1, 2, 5, 1);
      await par(3, 1, 2, 0);
      await par(4, 1);
      await par(2, 3, 4, 0);
    });

    it('lo que falta lo gana el rival, queda último y no toca lo jugado', async () => {
      expect((await baja(1, 'get')).body).toEqual({ regla: 'pierde_lo_que_falta', jugados: 2, faltan: 1, jugoLaMitad: true });
      expect((await baja(1, 'post', {}, 'ajeno')).status).toBe(403);
      expect((await baja(1)).body).toEqual({ efecto: 'perdido', partidos: 1 });
      const t = await tablaA();
      expect([t.E1, t.E4]).toEqual([[4, 3, 3, true], [expect.any(Number), 3, 1, false]]);
      // Cancelado: no es un resultado, así que no suma al ranking ni a las estadísticas.
      const faltaba = await M.Partido.findOne({ equipoLocal: equipos[3]._id }).lean();
      expect([faltaba.estado, faltaba.baja.efecto]).toEqual(['cancelado', 'perdido']);
      expect(await M.Partido.countDocuments({ estado: 'finalizado' })).toBe(3);
      expect((await baja(1)).body.codigo).toBe('YA_SE_BAJO');

      // Ocupa el descenso directo, así que no baja nadie más.
      await guardar({ promocion: 0, confirmar: true });
      const { resultado } = (await request(app).get(`/fases/${fase._id}/movimientos`)).body;
      expect(resultado.equipos.filter((e) => e.cambio === 'baja').map((e) => e.nombre)).toEqual(['E1']);
      expect(resultado.equipos.filter((e) => e.cambio === 'desciende')).toEqual([]);
    });

    it('si se anulan, no cuentan ni los jugados; deshacerlo vuelve todo a como estaba', async () => {
      const { recalcularFase } = await import('../../src/services/participacionFaseService.js');
      await recalcularFase(fase._id);
      const antes = await tablaA();
      expect((await baja(1, 'post', { regla: 'anula_sus_partidos' })).body).toEqual({ efecto: 'anulado', partidos: 3 });
      expect(await tablaA()).toMatchObject({ E1: [4, 0, 0, true], E2: [1, 3, 1, false], E3: [expect.any(Number), 0, 1, false], E4: [expect.any(Number), 0, 0, false] });
      expect(await M.Partido.countDocuments({ estado: 'finalizado' })).toBe(3);

      expect((await baja(1, 'delete')).status).toBe(200);
      expect(await tablaA()).toEqual(antes);
      expect(await M.Partido.countDocuments({ estado: 'programado', baja: null })).toBe(1);
      expect(await M.PT.countDocuments({ estado: 'baja' })).toBe(0);
      expect((await baja(1, 'delete')).body.codigo).toBe('NO_SE_BAJO');
    });

    it('según lo jugado depende de la mitad, y no se puede con un partido en juego ni con la tabla cerrada', async () => {
      await guardar({ bajaEnCurso: 'segun_lo_jugado', confirmar: true });
      expect((await baja(4)).body.efecto).toBe('anulado');
      await baja(4, 'delete');
      expect((await baja(1)).body.efecto).toBe('perdido');
      await baja(1, 'delete');
      await M.Partido.collection.updateOne({ equipoLocal: equipos[3]._id }, { $set: { estado: 'en_juego' } });
      expect((await baja(1)).body.codigo).toBe('EN_JUEGO');
      expect((await baja(1, 'post', { regla: 'x' })).status).toBe(409);
      await M.Fase.updateOne({ _id: fase._id }, { estado: 'finalizada' });
      expect((await baja(1)).body.codigo).toBe('TABLA_CERRADA');
    });
  });

  describe('aplicar el cambio', () => {
    const cerrar = () => request(app).post(`/fases/${fase._id}/finalizar`).set('Authorization', 'jefa').send({});
    const confirmar = (body = {}, user = 'jefa') => request(app).post(`/fases/${fase._id}/movimientos/confirmar`).set('Authorization', user).send(body);
    const id = (n) => String(equipos[n - 1]._id);
    let clausura, promocion;
    const divisiones = async () => {
      const pfs = await M.PF.find({ fase: clausura._id }).populate({ path: 'participacionTemporada', populate: 'equipo' }).lean();
      return ['A', 'B'].map((d) => pfs.filter((p) => p.division === d).map((p) => p.participacionTemporada.equipo.nombre).sort());
    };
    beforeEach(async () => {
      clausura = await M.Fase.create({ temporada: fase.temporada, nombre: 'Clausura', tipo: 'liga', orden: 2, creadoPor: 'jefa' });
      promocion = await M.Fase.findOne({ tipo: 'promocion' });
      await M.Partido.deleteMany({});
      await guardar({});
      jest.spyOn(console, 'log').mockImplementation(() => {});
    });
    const jugarPromocion = (marcadorLocal, marcadorVisitante) => M.Partido.collection.updateOne({ fase: promocion._id }, { $set: { estado: 'finalizado', marcadorLocal, marcadorVisitante } });

    it('cerrar la tabla arma la promoción una sola vez, y el cambio espera su resultado', async () => {
      expect((await confirmar()).body.codigo).toBe('TABLA_ABIERTA');
      expect((await cerrar()).body.detalles.promocion).toEqual({ partidos: 1, aviso: null });
      expect((await cerrar()).body.detalles.promocion).toEqual({ partidos: 0, aviso: null });
      const [partido, ...otros] = await M.Partido.find({ fase: promocion._id }).lean();
      expect(otros).toEqual([]);
      expect([String(partido.equipoLocal), String(partido.equipoVisitante), partido.fechaConfirmada]).toEqual([id(3), id(6), false]);
      expect(await M.EP.countDocuments({ partido: partido._id })).toBe(2);
      const r = await confirmar();
      expect([r.status, r.body.codigo, r.body.afectados]).toEqual([409, 'A_DEFINIR', [id(3), id(6)]]);
      expect(await divisiones()).toEqual([[], []]);
    });

    it('confirma dos veces sin duplicar, con bajas y correcciones, y frena si ya hay partidos', async () => {
      await cerrar();
      await jugarPromocion(1, 3);
      expect((await confirmar()).status).toBe(200);
      expect((await confirmar()).status).toBe(200);
      expect(await divisiones()).toEqual([['E1', 'E2', 'E5', 'E6'], ['E3', 'E4', 'E7', 'E8']]);

      // E8 no sigue y la organización sube a E7.
      expect((await confirmar({ bajas: [id(8)], ubicaciones: [{ equipo: id(7), division: 'A' }] })).status).toBe(200);
      expect(await divisiones()).toEqual([['E1', 'E2', 'E5', 'E6', 'E7'], ['E3', 'E4']]);
      const guardado = (await M.Fase.findById(fase._id).lean()).cambioDivisiones;
      expect(guardado.por).toBe('jefa');
      expect(guardado.equipos.find((e) => String(e.equipo) === id(7)).motivo).toBe('Ubicado por la organización');
      expect(guardado.equipos.find((e) => String(e.equipo) === id(8)).a).toBeNull();

      await M.Partido.collection.insertOne({ fase: clausura._id, estado: 'programado' });
      expect((await confirmar()).body.codigo).toBe('YA_TIENE_PARTIDOS');
      expect((await confirmar({ ubicaciones: [{ equipo: id(7), division: 'Z' }] })).status).toBe(400);
      expect((await confirmar({}, 'ajeno')).status).toBe(403);
    });

    it('un equipo nuevo entra en la última, y un empate total lo decide la organización', async () => {
      const nuevo = await M.Equipo.create({ nombre: 'E9', creadoPor: 'x' });
      await M.PT.create({ equipo: nuevo._id, temporada: fase.temporada, creadoPor: 'jefa' });
      await guardar({ promocion: 0 });
      const pts = await M.PT.find({ equipo: { $in: [id(3), id(4)] } });
      await M.PF.updateMany({ fase: fase._id, participacionTemporada: { $in: pts.map((p) => p._id) } }, { puntos: 5 });
      expect((await cerrar()).body.detalles.promocion).toBeNull();
      const r = await confirmar();
      expect([r.body.codigo, r.body.afectados.sort()]).toEqual(['EMPATE', [id(3), id(4)].sort()]);
      expect((await confirmar({ ubicaciones: [{ equipo: id(3), division: 'B' }, { equipo: id(4), division: 'A' }] })).status).toBe(200);
      expect(await divisiones()).toEqual([['E1', 'E2', 'E4', 'E5'], ['E3', 'E6', 'E7', 'E8', 'E9']]);
    });

    it('la edición siguiente arranca con todos ubicados, y reabrir la tabla borra lo confirmado', async () => {
      await M.Fase.deleteOne({ _id: clausura._id });
      const liga = (await M.Temporada.findById(fase.temporada).lean()).competencia;
      const anterior = async () => (await request(app).get(`/competencias/${liga}/alta-guiada`).set('Authorization', 'jefa')).body.anterior;
      expect((await anterior()).tablaAbierta).toBe(fase.nombre);
      await cerrar();
      expect((await anterior()).tablaAbierta).toBeNull();
      const zonas = (lista) => Object.fromEntries(lista.map((e) => [e.equipo, e.zona]));
      // Sin la promoción, esos dos figuran a definir donde estaban.
      expect((await anterior()).equipos.filter((e) => e.aDefinir).map((e) => e.equipo).sort()).toEqual([id(3), id(6)].sort());

      await jugarPromocion(1, 3);
      expect(zonas((await anterior()).equipos)).toMatchObject({ [id(3)]: 'B', [id(4)]: 'B', [id(5)]: 'A', [id(6)]: 'A' });
      const r = await confirmar({ bajas: [id(1)] });
      expect([r.status, r.body.proximo]).toEqual([200, null]);
      const lista = (await anterior()).equipos;
      expect(lista.some((e) => e.equipo === id(1))).toBe(false);
      expect(lista.find((e) => e.equipo === id(5)).cambio).toBe('asciende');

      await request(app).put(`/fases/${fase._id}`).set('Authorization', 'jefa').send({ estado: 'en_curso' });
      expect((await M.Fase.findById(fase._id).lean()).cambioDivisiones).toBeNull();
    });
  });
});
