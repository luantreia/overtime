// Chequeo de anomalías: SOLO LECTURA. No escribe en la base.
// Uso: node -r dotenv/config scripts/chequeoAnomalias.js [--umbral-horas=168]
// Imprime JSON a stdout. Código de salida 1 si hay anomalías (apto para CI, no conectado a ci.yml).
// Umbral de "partido colgado" (en_juego sin actividad):
//   - Valor actual por defecto: 168 h (7 días), igual que cerrarPartidosColgados.js.
//   - El informe 33 propone 6 h. Ese cambio NO está decidido: no se modificó el valor.
//   - Cómo cambiarlo: pasar el parámetro por línea de comando, p. ej. --umbral-horas=6.
//     No hay variable de entorno para esto. Valor inválido (no numérico o <= 0) → sale con código 2.
//   - El script no está conectado a CI (.github/workflows/ci.yml); se corre a mano.
import mongoose from 'mongoose';
import Partido from '../src/models/Partido/Partido.js';
import { chequearPartidos } from '../src/utils/reglasAnomalias.js';

const argUmbral = process.argv.find((a) => a.startsWith('--umbral-horas='));
const horas = argUmbral ? Number(argUmbral.split('=')[1]) : 168;
if (!Number.isFinite(horas) || horas <= 0) {
  console.error('umbral inválido');
  process.exit(2);
}

const uri = process.env.MONGO_URI;
if (!uri) {
  console.error('MONGO_URI no definido');
  process.exit(2);
}

await mongoose.connect(uri);
try {
  const partidos = await Partido.find(
    { $or: [{ estado: 'en_juego' }, { isRanked: true, estado: 'finalizado' }] },
    { estado: 1, updatedAt: 1, isRanked: 1, ratingDeltas: 1 }
  ).lean();
  const resultado = chequearPartidos(partidos, { ahoraMs: Date.now(), umbralColgadoMs: horas * 3600e3 });
  console.log(JSON.stringify({ umbralHoras: horas, ...resultado }, null, 2));
  process.exitCode = resultado.total > 0 ? 1 : 0;
} finally {
  await mongoose.disconnect();
}
