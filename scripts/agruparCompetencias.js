// Agrupa las competencias que ya existen en su certamen ("el Nacional" y sus categorías) y sus
// temporadas en ediciones. No toca partidos, equipos, estadísticas ni nombres.
//
//   node scripts/agruparCompetencias.js            # muestra cómo quedaría (no escribe)
//   node scripts/agruparCompetencias.js --commit   # escribe en la base de MONGO_URI
//
// Se puede repetir: lo que ya está agrupado se saltea. Se deshace desde Organizaciones, o con
// PUT /api/certamenes/de/:id { certamen: null }.
import 'dotenv/config';
import mongoose from 'mongoose';
import Organizacion from '../src/models/Organizacion.js';
import Competencia from '../src/models/Competencia/Competencia.js';
import Temporada from '../src/models/Competencia/Temporada.js';
import Certamen from '../src/models/Competencia/Certamen.js';
import Edicion from '../src/models/Competencia/Edicion.js';
import { crearCertamen, ordenarCategorias, ubicarCategoria } from '../src/services/certamenService.js';

const COMMIT = process.argv.includes('--commit');
// --solo="Torneo Nacional": sólo esa.
const SOLO = process.argv.find((a) => a.startsWith('--solo='))?.slice(7);

// `sinLibres`: las Libres viejas de la liga y del Nacional quedan sueltas (decisión del dueño).
const PLAN = [
  { organizacion: 'Dodgeball Buenos Aires', nombre: 'Liga Dodgeball Buenos Aires', tipo: 'liga', son: /^Liga /i, sinLibres: true },
  { organizacion: 'Dodgeball Argentina', nombre: 'Torneo Nacional', tipo: 'torneo', son: /^Torneo Nacional /i, sinLibres: true },
  { organizacion: 'Latinoamérica Dodgeball', nombre: 'Torneo Panamericano', tipo: 'torneo', son: /^Torneo Panamericano /i },
  { organizacion: 'World Dodgeball Federation', nombre: 'World Championship', tipo: 'torneo', son: /World Championship$/i },
];

const main = async () => {
  if (!process.env.MONGO_URI) throw new Error('Falta MONGO_URI en el entorno.');
  // Sin --commit no se crea nada, ni siquiera los índices de las colecciones nuevas.
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
  console.log(`Modo: ${COMMIT ? 'COMMIT (escribe)' : 'PRUEBA (no escribe)'}`);
  if (COMMIT) for (const m of [Certamen, Edicion]) { await m.createCollection(); await m.createIndexes(); }

  const plan = PLAN.filter((p) => !SOLO || p.nombre === SOLO);
  if (!plan.length) throw new Error(`No hay nada en el plan que se llame "${SOLO}".`);
  for (const p of plan) {
    const orgs = await Organizacion.find({ nombre: p.organizacion }).select('_id').lean();
    if (orgs.length !== 1) throw new Error(`"${p.organizacion}": se esperaba una organización y hay ${orgs.length}.`);
    const suyas = ordenarCategorias((await Competencia.find({ organizacion: orgs[0]._id })
      .select('nombre modalidad categoria certamen creadoPor').lean()).filter((c) => p.son.test(c.nombre) && !(p.sinLibres && c.categoria === 'Libre')));
    const claves = suyas.map((c) => `${c.modalidad} ${c.categoria}`);
    if (new Set(claves).size !== claves.length) throw new Error(`"${p.nombre}": hay dos competencias de la misma categoría.`);

    console.log(`\n## ${p.nombre} (${p.organizacion}) · ${suyas.length} categorías`);
    const ediciones = new Map();
    for (const c of suyas) {
      console.log(`   ${c.modalidad} ${c.categoria}  ←  ${c.nombre}${c.certamen ? '  (ya agrupada)' : ''}`);
      for (const t of await Temporada.find({ competencia: c._id }).select('nombre fechaInicio').lean()) {
        const e = ediciones.get(t.nombre.trim().toLowerCase()) ?? { nombre: t.nombre.trim(), desde: t.fechaInicio, de: [] };
        e.de.push(`${c.modalidad} ${c.categoria}`);
        ediciones.set(t.nombre.trim().toLowerCase(), e);
      }
    }
    for (const e of [...ediciones.values()].sort((a, b) => new Date(a.desde ?? 0) - new Date(b.desde ?? 0))) {
      console.log(`   · Edición ${e.nombre}: ${e.de.length} (${e.de.join(', ')})`);
    }

    const pendientes = suyas.filter((c) => !c.certamen);
    if (!COMMIT || !pendientes.length) continue;
    const session = await mongoose.startSession();
    await session.withTransaction(async () => {
      const yaEsta = suyas.find((c) => c.certamen)?.certamen;
      const certamen = yaEsta ?? (await crearCertamen({
        organizacion: orgs[0]._id, nombre: p.nombre, tipo: p.tipo, creadoPor: suyas[0].creadoPor,
      }, session))._id;
      for (const c of pendientes) await ubicarCategoria(c, certamen, session);
    });
    await session.endSession();
    console.log(`   Guardado: ${pendientes.length} categorías.`);
  }
  const sueltas = await Competencia.find({ certamen: null }).select('nombre').sort('nombre').lean();
  if (COMMIT) console.log(`\nQuedan sueltas: ${sueltas.map((c) => c.nombre).join(' | ')}`);
  console.log(COMMIT ? '\nListo.' : '\nPrueba terminada. No se escribió nada.');
  await mongoose.disconnect();
};

main().catch(async (err) => {
  console.error('Error:', err.message);
  await mongoose.disconnect();
  process.exit(1);
});
