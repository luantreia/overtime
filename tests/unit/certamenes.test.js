import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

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
let app, mongo, org, otra, foam, cloth, suelta, equipos;
const id = (d) => String(d?._id ?? d);
const pedir = (metodo, ruta, body, user = 'jefa') => {
  const r = request(app)[metodo](ruta);
  if (user) r.set('Authorization', user);
  return body ? r.send(body) : r;
};
const agrupar = (c, body, user) => pedir('put', `/certamenes/de/${id(c)}`, body, user);
const detalle = async (cid) => (await pedir('get', `/certamenes/${id(cid)}`, null, null)).body;
const contar = async () => Object.fromEntries(await Promise.all(Object.keys(M).map(async (m) => [m, await M[m].countDocuments()])));

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  M.Org = await cargar('models/Organizacion.js');
  M.Miembro = await cargar('models/Organizacion/MiembroOrganizacion.js');
  M.Afiliacion = await cargar('models/Organizacion/Afiliacion.js');
  M.Certamen = await cargar('models/Competencia/Certamen.js');
  M.Edicion = await cargar('models/Competencia/Edicion.js');
  M.Competencia = await cargar('models/Competencia/Competencia.js');
  M.Temporada = await cargar('models/Competencia/Temporada.js');
  M.Fase = await cargar('models/Competencia/Fase.js');
  M.Equipo = await cargar('models/Equipo/Equipo.js');
  M.PT = await cargar('models/Equipo/ParticipacionTemporada.js');
  M.PF = await cargar('models/Equipo/ParticipacionFase.js');
  M.EC = await cargar('models/Equipo/EquipoCompetencia.js');
  M.Partido = await cargar('models/Partido/Partido.js');
  M.EP = await cargar('models/Equipo/EquipoPartido.js');
  M.Solicitud = await cargar('models/SolicitudEdicion.js');
  app = express();
  app.use(express.json());
  app.use('/competencias', await cargar('routes/Competencias/competencias.js'));
  app.use('/temporadas', await cargar('routes/Competencias/temporadas.js'));
  app.use('/certamenes', await cargar('routes/Competencias/certamenes.js'));
  await Promise.all(Object.values(M).map((m) => m.createCollection()));
  await Promise.all(Object.values(M).map((m) => m.syncIndexes()));
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

const competencia = (nombre, modalidad, categoria, extra = {}) => M.Competencia.create({
  nombre, modalidad, categoria, organizacion: org._id, tipo: 'torneo', fechaInicio: new Date('2025-01-01'), creadoPor: 'jefa', ...extra,
});
const temporada = (c, nombre, anio, extra = {}) => M.Temporada.create({
  competencia: c._id, nombre, fechaInicio: new Date(`${anio}-10-01`), fechaFin: new Date(`${anio}-10-04`), creadoPor: 'jefa', ...extra,
});

beforeEach(async () => {
  await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
  org = await M.Org.create({ nombre: 'Argentina', creadoPor: 'jefa' });
  otra = await M.Org.create({ nombre: 'Otra', creadoPor: 'ajeno' });
  equipos = await M.Equipo.create(Array.from({ length: 4 }, (_, i) => ({ nombre: `Equipo ${i}`, creadoPor: `dt${i}` })));
  cloth = await competencia('Nacional Cloth Mixto', 'Cloth', 'Mixto');
  foam = await competencia('Nacional Foam Femenino', 'Foam', 'Femenino');
  suelta = await competencia('Copa', 'Foam', 'Libre');
});

describe('agrupar lo que ya existe', () => {
  let nacional;
  beforeEach(async () => {
    await temporada(foam, '2025', 2025, { estado: 'finalizada', ganador: equipos[0]._id });
    await temporada(cloth, '2025', 2025);
    await temporada(foam, '2023', 2023, { estado: 'finalizada' });
    nacional = (await agrupar(foam, { nombre: 'Nacional' })).body.certamen;
    expect((await agrupar(cloth, { certamen: nacional })).status).toBe(200);
  });

  it('junta por año las categorías que se jugaron, con su campeón', async () => {
    const d = await detalle(nacional);
    expect(d.categorias.map((c) => [c.modalidad, c.categoria])).toEqual([['Foam', 'Femenino'], ['Cloth', 'Mixto']]);
    expect(d.ediciones.map((e) => [e.nombre, e.estado, e.categorias.length])).toEqual([['2025', 'finalizada', 2], ['2023', 'finalizada', 1]]);
    expect(d.ediciones[0].categorias.map((c) => c.ganador?.nombre ?? null)).toEqual(['Equipo 0', null]);
    expect(JSON.stringify(d)).not.toMatch(/creadoPor|administradores|jefa/);
    const lista = (await pedir('get', '/competencias', null, null)).body;
    expect(lista.map((c) => [c.nombre, c.certamen?.nombre ?? null]).sort()).toEqual([['Copa', null], ['Nacional Cloth Mixto', 'Nacional'], ['Nacional Foam Femenino', 'Nacional']]);
  });

  it('una temporada nueva entra sola en su edición, y renombrarla la lleva a la que corresponde', async () => {
    const crear = async (c, nombre) => (await pedir('post', '/temporadas', { competencia: id(c), nombre, fechaInicio: '2027-10-01' })).body;
    const a = await crear(foam, '2027');
    const b = await crear(cloth, '2027 ');
    expect(a.edicion).toBe(b.edicion);
    const c = await crear(suelta, '2027');
    expect(c.edicion).toBeNull();
    const cambiada = (await pedir('put', `/temporadas/${a._id}`, { nombre: '2026', edicion: id(otra) })).body;
    expect(cambiada.edicion).not.toBe(b.edicion);
    // Sola en su edición: cambia el nombre de la edición, no abre otra.
    const ediciones = await M.Edicion.countDocuments();
    expect((await pedir('put', `/temporadas/${a._id}`, { nombre: 'Córdoba 2026' })).body.edicion).toBe(cambiada.edicion);
    expect(await M.Edicion.countDocuments()).toBe(ediciones);
    expect((await detalle(nacional)).ediciones.map((e) => [e.nombre, e.estado])).toContainEqual(['2027', 'proxima']);
  });

  it('no mezcla: ni categoría repetida, ni otra organización, ni gente sin permiso', async () => {
    const repetida = await competencia('Otro femenino', 'Foam', 'Femenino');
    expect((await agrupar(repetida, { certamen: nacional })).status).toBe(409);
    const ajena = await competencia('Ajena', 'Cloth', 'Libre', { organizacion: otra._id });
    expect((await agrupar(ajena, { certamen: nacional }, 'ajeno')).status).toBe(400);
    expect((await agrupar(suelta, { certamen: nacional }, 'ajeno')).status).toBe(403);
    expect((await agrupar(suelta, {})).status).toBe(400);
    expect((await agrupar(suelta, { nombre: 'nacional' })).status).toBe(409);
    expect((await pedir('put', `/certamenes/${nacional}`, { nombre: 'X' }, 'ajeno')).status).toBe(403);
    expect((await pedir('put', `/certamenes/${nacional}`, { nombre: 'Nacional Argentino', organizacion: id(otra) })).body.nombre).toBe('Nacional Argentino');
    // Por la ruta de siempre tampoco se cambia.
    await pedir('put', `/competencias/${id(suelta)}`, { certamen: nacional });
    expect((await M.Competencia.findById(suelta._id)).certamen).toBeNull();
  });

  it('al soltarlas todas, el certamen desaparece y las temporadas quedan', async () => {
    await agrupar(foam, { certamen: null });
    expect((await detalle(nacional)).ediciones.map((e) => e.nombre)).toEqual(['2025']);
    await agrupar(cloth, { certamen: null });
    expect((await pedir('get', `/certamenes/${nacional}`, null, null)).status).toBe(404);
    expect([await M.Edicion.countDocuments(), await M.Temporada.countDocuments({ edicion: null })]).toEqual([0, 3]);
  });
});

describe('armar la edición completa', () => {
  const cuando = { nombre: '2027', fechaInicio: '2027-10-08', fechaFin: '2027-10-11' };
  const liga = (extra) => ({ formato: 'liga', equipos: [], ...extra });
  const alta = (body, user) => pedir('post', '/certamenes/alta-guiada', { temporada: cuando, ...body }, user);

  it('un certamen nuevo con sus categorías, los afiliados adentro y los partidos armados', async () => {
    await M.Afiliacion.create(equipos.slice(0, 2).map((e) => ({
      organizacion: org._id, equipo: e._id, estado: 'activa', iniciadaPor: 'afiliado', pedidaPor: 'x', clave: `${org._id}:${e._id}`, vence: new Date('2030-01-01'),
    })));
    const r = await alta({
      certamen: { organizacion: id(org), nombre: 'Liga', tipo: 'liga' },
      categorias: [
        liga({ modalidad: 'Foam', categoria: 'Mixto', equipos: equipos.map((e) => ({ equipo: id(e) })), generarFixture: true }),
        liga({ modalidad: 'Cloth', categoria: 'Mixto', equipos: [{ equipo: id(equipos[0]) }] }),
      ],
    });
    expect([r.status, r.body.message]).toEqual([201, undefined]);
    expect(r.body.categorias).toMatchObject([
      { nombre: 'Foam Mixto', inscriptos: 2, invitados: 2, partidos: 1 }, { nombre: 'Cloth Mixto', inscriptos: 1, invitados: 0, partidos: 0 },
    ]);
    const d = await detalle(r.body.certamenId);
    expect(d.ediciones).toHaveLength(1);
    expect(d.ediciones[0].categorias.map((c) => c.equipos)).toEqual([2, 1]);
    expect(d.categorias.map((c) => c.nombre)).toEqual(['Liga Foam Mixto', 'Liga Cloth Mixto']);
  });

  it('repite las que existen, suma una nueva, y si una falla no queda nada', async () => {
    const t = await temporada(foam, '2026', 2026, { estado: 'finalizada' });
    await M.Fase.create({ temporada: t._id, nombre: 'Regular', tipo: 'liga', orden: 0, creadoPor: 'jefa' });
    await M.PT.create({ temporada: t._id, equipo: equipos[0]._id, creadoPor: 'jefa' });
    const nacional = (await agrupar(foam, { nombre: 'Nacional' })).body.certamen;
    await agrupar(cloth, { certamen: nacional });

    const datos = (await pedir('get', `/certamenes/${nacional}/alta-guiada`)).body;
    expect(datos.categorias.map((c) => [c.competencia.categoria, c.anterior?.nombre ?? null, c.enUltima])).toEqual([['Femenino', '2026', true], ['Mixto', null, false]]);
    expect((await pedir('get', `/certamenes/${nacional}/alta-guiada`, null, 'ajeno')).status).toBe(403);

    const categorias = [
      { competenciaId: id(foam), copiarDe: id(t), equipos: [{ equipo: id(equipos[0]) }] },
      liga({ modalidad: 'Foam', categoria: 'Masculino' }),
    ];
    const antes = await contar();
    const mala = await alta({ certamenId: nacional, categorias: [...categorias, liga({ modalidad: 'Cloth', categoria: 'Mixto' })] });
    expect([mala.status, mala.body.message]).toEqual([409, 'Cloth Mixto: Esa competencia ya tiene Cloth Mixto.']);
    expect(await contar()).toEqual(antes);

    expect((await alta({ certamenId: nacional, categorias }, 'ajeno')).status).toBe(403);
    expect((await alta({ certamenId: nacional, categorias: [{ ...categorias[0], competenciaId: id(suelta) }] })).status).toBe(400);
    expect((await alta({ certamenId: nacional, categorias: [categorias[0], categorias[0]] })).status).toBe(400);
    expect((await alta({ certamenId: nacional, categorias: [] })).status).toBe(400);

    const [a, b] = await Promise.all([alta({ certamenId: nacional, categorias }), alta({ certamenId: nacional, categorias })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect((await detalle(nacional)).ediciones.map((e) => [e.nombre, e.categorias.length])).toEqual([['2027', 2], ['2026', 1]]);
  });

  it('quien organiza una sola categoría arma ésa y no puede sumar otras', async () => {
    const nacional = (await agrupar(foam, { nombre: 'Nacional' })).body.certamen;
    await agrupar(cloth, { certamen: nacional });
    await M.Competencia.updateOne({ _id: foam._id }, { administradores: ['ayuda'] });
    const datos = (await pedir('get', `/certamenes/${nacional}/alta-guiada`, null, 'ayuda')).body;
    expect([datos.categorias.length, datos.ajenas]).toEqual([1, [{ modalidad: 'Cloth', categoria: 'Mixto' }]]);
    const propia = liga({ competenciaId: id(foam) });
    expect((await alta({ certamenId: nacional, categorias: [propia, liga({ modalidad: 'Cloth', categoria: 'Libre' })] }, 'ayuda')).status).toBe(403);
    expect((await alta({ certamenId: nacional, categorias: [propia, liga({ competenciaId: id(cloth) })] }, 'ayuda')).status).toBe(403);
    expect((await alta({ certamenId: nacional, categorias: [propia] }, 'ayuda')).status).toBe(201);
  });
});

describe('LoD', () => {
  const foamF = { modalidad: 'Foam', categoria: 'Femenino' };
  const clothL = { modalidad: 'Cloth', categoria: 'Libre' };
  const alta = (body, user) => pedir('post', '/certamenes/lod', body, user);
  const nueva = (categorias, user) => alta({ organizacion: id(org), nombre: 'LoD Moran', categorias }, user);

  it('nace con todas sus modalidades, con ranking y sin temporadas; después se le suma otra', async () => {
    const r = await nueva([clothL, { modalidad: 'Foam', categoria: 'Libre' }]);
    expect(r.status).toBe(201);
    const s = await alta({ certamenId: r.body.certamenId, categorias: [foamF] });
    expect(s.body.categorias).toEqual([expect.objectContaining({ nombre: 'LoD Moran Foam Femenino', ...foamF })]);
    const d = await detalle(r.body.certamenId);
    expect(d.categorias.map((c) => [c.modalidad, c.categoria, c.rankedEnabled, c.estado])).toEqual([
      ['Foam', 'Femenino', true, 'en_curso'], ['Foam', 'Libre', true, 'en_curso'], ['Cloth', 'Libre', true, 'en_curso'],
    ]);
    expect(await M.Temporada.countDocuments()).toBe(0);
  });

  it('a una que iba sola la junta con la nueva, sin cambiarle el nombre', async () => {
    await M.Competencia.updateOne({ _id: suelta._id }, { rankedEnabled: true });
    const r = await alta({ competenciaId: id(suelta), categorias: [foamF] });
    expect(r.status).toBe(201);
    const d = await detalle(r.body.certamenId);
    expect([d.nombre, d.categorias.map((c) => c.nombre)]).toEqual(['Copa', ['Copa Foam Femenino', 'Copa']]);
  });

  it('si algo no va, no queda nada a medias', async () => {
    const { certamenId } = (await nueva([clothL])).body;
    const torneo = (await agrupar(foam, { nombre: 'Nacional' })).body.certamen;
    const antes = await contar();
    const esperado = [
      [{ certamenId, categorias: [foamF, clothL] }, undefined, 409],
      [{ certamenId: torneo, categorias: [clothL] }, undefined, 400],
      [{ competenciaId: id(suelta), categorias: [foamF] }, undefined, 400],
      [{ certamenId, categorias: [] }, undefined, 400],
      [{ certamenId, categorias: [{ modalidad: 'Foam', categoria: 'Otra' }] }, undefined, 400],
      [{ certamenId, categorias: [foamF] }, 'ajeno', 403],
      [{ certamenId, categorias: [foamF] }, null, 401],
      [{ certamenId: { $ne: null }, categorias: [foamF] }, undefined, 404],
      [{ organizacion: id(org), nombre: ' lod moran ', categorias: [foamF] }, undefined, 409],
      [{ organizacion: id(org), nombre: ' ', categorias: [foamF] }, undefined, 400],
    ];
    for (const [body, user, status] of esperado) expect([body, (await alta(body, user)).status]).toEqual([body, status]);
    expect(await contar()).toEqual(antes);
  });

  it('un doble toque no crea la modalidad dos veces', async () => {
    const { certamenId } = (await nueva([clothL])).body;
    const r = await Promise.all([1, 2].map(() => alta({ certamenId, categorias: [foamF] })));
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(await M.Competencia.countDocuments({ certamen: certamenId, ...foamF })).toBe(1);
  });
});
