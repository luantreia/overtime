// scripts/recalcularTotalesPendientes.js
//
// Recalcula los totales (EstadisticasJugadorPartido y EstadisticasEquipoPartido) de los
// jugadores que tienen filas por set en 'pendiente_aprobacion'.
//
// POR QUÉ
//
// Hasta la auditoría 2026-12-20 (#8), el agregador sumaba las filas pendientes, así que un
// total ya publicado podía mostrar números sin aprobar. El agregador ya las excluye, pero
// sólo corrige un total cuando algo lo vuelve a calcular. Este script los recalcula de una vez.
//
// Respeta los totales cargados a mano (tipoCaptura 'manual'): no los toca, igual que la app.
//
// USO
//   node -r dotenv/config scripts/recalcularTotalesPendientes.js            # dry-run
//   node -r dotenv/config scripts/recalcularTotalesPendientes.js --commit

import mongoose from 'mongoose';
import EstadisticasJugadorSet from '../src/models/Jugador/EstadisticasJugadorSet.js';
import EstadisticasJugadorPartido from '../src/models/Jugador/EstadisticasJugadorPartido.js';
import '../src/models/Jugador/JugadorPartido.js';
import '../src/models/Equipo/EstadisticasEquipoPartido.js';
import { recalcularAgregadosDeJugadorPartido } from '../src/utils/estadisticasAggregator.js';

const COMMIT = process.argv.includes('--commit');
const CAMPOS = ['throws', 'hits', 'outs', 'catches'];

async function main() {
  if (!process.env.MONGO_URI) throw new Error('Falta MONGO_URI');
  await mongoose.connect(process.env.MONGO_URI);

  const afectados = await EstadisticasJugadorSet.distinct('jugadorPartido', {
    estadoPublicacion: 'pendiente_aprobacion',
  });

  let cambiarian = 0;
  let manuales = 0;
  for (const jpId of afectados) {
    const total = await EstadisticasJugadorPartido.findOne({ jugadorPartido: jpId }).lean();
    if (total?.tipoCaptura === 'manual') { manuales++; continue; }

    const filas = await EstadisticasJugadorSet.find({
      jugadorPartido: jpId,
      estadoPublicacion: { $nin: ['rechazada', 'pendiente_aprobacion'] },
    }).lean();
    const nuevo = Object.fromEntries(CAMPOS.map((c) => [c, filas.reduce((a, f) => a + (f[c] || 0), 0)]));
    const difiere = !total || CAMPOS.some((c) => (total[c] || 0) !== nuevo[c]);
    if (!difiere) continue;

    cambiarian++;
    const antes = total ? CAMPOS.map((c) => total[c] || 0).join('/') : '(sin total)';
    console.log(`jugadorPartido ${jpId}: ${antes} -> ${CAMPOS.map((c) => nuevo[c]).join('/')}`);
    if (COMMIT) await recalcularAgregadosDeJugadorPartido(jpId, total?.creadoPor || 'script');
  }

  console.log(`\nJugadores con filas pendientes: ${afectados.length} (manuales, sin tocar: ${manuales})`);
  console.log(`${COMMIT ? 'Recalculados' : 'Se recalcularían'}: ${cambiarian}  (throws/hits/outs/catches)`);
  console.log(`Modo: ${COMMIT ? 'commit' : 'dry-run'}`);
  await mongoose.disconnect();
}

main().catch(async (e) => { console.error(e); await mongoose.disconnect(); process.exit(1); });
