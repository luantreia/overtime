import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Partido from '../../src/models/Partido/Partido.js';
import '../../src/models/Competencia/Fase.js';
import '../../src/models/Competencia/Competencia.js';
import '../../src/models/Equipo/ParticipacionFase.js';
import '../../src/models/Sede/Sede.js';
import { generarDobleEliminacion } from '../../src/utils/generarDobleEliminacion.js';

/**
 * La estructura de la llave (llave, ronda, condicional y enlaces de avance) tiene que sobrevivir
 * a un insertMany real. Antes el schema no tenía esos campos y Mongoose los descartaba en silencio.
 */
let mongo;
const oid = () => new mongoose.Types.ObjectId();

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Partido.syncIndexes();
}, 60000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await Partido.deleteMany({});
});

const participantes = (n) =>
  Array.from({ length: n }, (_, i) => ({
    _id: oid(),
    seed: i + 1,
    participacionTemporada: { equipo: { _id: oid() } },
  }));

test('la llave de doble eliminación se guarda y se lee completa', async () => {
  const datosBase = {
    competencia: oid(), temporada: oid(), fase: oid(),
    creadoPor: 'test-user', estado: 'programado', categoria: 'Masculino', modalidad: 'Foam', fecha: new Date('2027-01-01'),
  };
  const faseDoble = { tipo: 'playoff', configuracion: { playoff: { formato: 'doble_eliminacion' } } };
  const generados = generarDobleEliminacion(participantes(8), datosBase, faseDoble);

  await Partido.insertMany(generados);
  const guardados = await Partido.find({ llave: { $ne: null } }).lean();

  expect(guardados).toHaveLength(generados.length);
  expect(guardados.filter((p) => p.llave === 'ganadores')).toHaveLength(7);
  expect(guardados.filter((p) => p.llave === 'perdedores')).toHaveLength(6);
  expect(guardados.filter((p) => p.llave === 'gran_final')).toHaveLength(2);
  expect(guardados.filter((p) => p.condicional === true)).toHaveLength(1);

  const primeraDeGanadores = guardados.find((p) => p.llave === 'ganadores' && p.ronda === 1 && p.posicionBracket === 0);
  expect(primeraDeGanadores.avanzaGanadorA).toEqual(
    expect.objectContaining({ llave: 'ganadores', ronda: 2, posicion: 0, slot: 'local' })
  );
  expect(primeraDeGanadores.avanzaPerdedorA).toEqual(
    expect.objectContaining({ llave: 'perdedores', ronda: 1, posicion: 0, slot: 'local' })
  );
});

test('un partido de liga no recibe campos de llave', async () => {
  const p = await Partido.create({
    competencia: oid(), temporada: oid(), fase: oid(),
    creadoPor: 'test-user', equipoLocal: oid(), equipoVisitante: oid(), fecha: new Date('2027-01-02'),
    categoria: 'Masculino', modalidad: 'Foam',
  });
  expect(p.llave).toBeNull();
  expect(p.avanzaGanadorA).toBeNull();
});
