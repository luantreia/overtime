// scripts/backfillEquiposPartido.js
//
// Completa equipoLocal/equipoVisitante en partidos que tienen participacionFase* pero
// quedaron sin equipo.
//
// POR QUÉ PASÓ
//
// El pre-save de Partido resolvía el equipo vía participacionTemporada.equipoCompetencia.equipo,
// un camino que no existe en el schema (ParticipacionTemporada guarda `equipo` directo). Los
// partidos creados sólo con participaciones quedaban sin equipos, sin grupo/división y con
// nombre "Local vs Visitante". Corregido en el modelo (auditoría 2026-12-20, #9).
//
// Usa updateOne (no save) a propósito: no queremos disparar el post-save (recálculo de tabla,
// ranked) en masa desde un backfill. Si algún partido ya está finalizado, se lista aparte para
// recalcular su tabla después.
//
// USO
//   node -r dotenv/config scripts/backfillEquiposPartido.js            # dry-run
//   node -r dotenv/config scripts/backfillEquiposPartido.js --commit

import mongoose from 'mongoose';
import Partido from '../src/models/Partido/Partido.js';
import ParticipacionFase from '../src/models/Equipo/ParticipacionFase.js';
import '../src/models/Equipo/ParticipacionTemporada.js';
import '../src/models/Equipo/Equipo.js';

const COMMIT = process.argv.includes('--commit');

async function equipoDesdeParticipacion(pfId) {
  if (!pfId) return { equipo: null, pf: null };
  const pf = await ParticipacionFase.findById(pfId)
    .populate({ path: 'participacionTemporada', populate: { path: 'equipo', select: 'nombre' } })
    .lean();
  return { equipo: pf?.participacionTemporada?.equipo || null, pf };
}

async function main() {
  if (!process.env.MONGO_URI) throw new Error('Falta MONGO_URI');
  await mongoose.connect(process.env.MONGO_URI);

  const candidatos = await Partido.find({
    $or: [
      { participacionFaseLocal: { $ne: null }, equipoLocal: null },
      { participacionFaseVisitante: { $ne: null }, equipoVisitante: null },
    ],
  }).select('participacionFaseLocal participacionFaseVisitante equipoLocal equipoVisitante estado nombrePartido grupo division').lean();

  console.log(`${candidatos.length} partidos sin equipo con participaciones. Modo: ${COMMIT ? 'COMMIT' : 'dry-run'}`);
  let arreglados = 0;
  const finalizados = [];
  const sinResolver = [];

  for (const p of candidatos) {
    const set = {};
    const [loc, vis] = await Promise.all([
      p.equipoLocal ? { equipo: null, pf: null } : equipoDesdeParticipacion(p.participacionFaseLocal),
      p.equipoVisitante ? { equipo: null, pf: null } : equipoDesdeParticipacion(p.participacionFaseVisitante),
    ]);
    if (loc.equipo) set.equipoLocal = loc.equipo._id;
    if (vis.equipo) set.equipoVisitante = vis.equipo._id;

    if (loc.pf && vis.pf) {
      if (!p.grupo && loc.pf.grupo && loc.pf.grupo === vis.pf.grupo) set.grupo = loc.pf.grupo;
      if (!p.division && loc.pf.division && loc.pf.division === vis.pf.division) set.division = loc.pf.division;
    }
    if ((!p.nombrePartido || /^Local vs Visitante$/i.test(p.nombrePartido)) && loc.equipo?.nombre && vis.equipo?.nombre) {
      set.nombrePartido = `${loc.equipo.nombre} vs ${vis.equipo.nombre}`;
    }

    if (!set.equipoLocal && !set.equipoVisitante) { sinResolver.push(String(p._id)); continue; }
    console.log(`  ${p._id} [${p.estado}] →`, JSON.stringify(set));
    if (p.estado === 'finalizado') finalizados.push(String(p._id));
    if (COMMIT) await Partido.updateOne({ _id: p._id }, { $set: set });
    arreglados++;
  }

  console.log(`\n${COMMIT ? 'Actualizados' : 'Se actualizarían'}: ${arreglados}`);
  if (sinResolver.length) console.log(`Sin resolver (participación inexistente o sin equipo): ${sinResolver.length}\n  ${sinResolver.join('\n  ')}`);
  if (finalizados.length) console.log(`Finalizados (recalcular tabla de su fase después): ${finalizados.length}\n  ${finalizados.join('\n  ')}`);
  await mongoose.disconnect();
}

main().catch(async (e) => { console.error(e); await mongoose.disconnect(); process.exit(1); });
