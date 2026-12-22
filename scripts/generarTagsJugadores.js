// Asigna tag a las fichas de jugador que no lo tienen (las anteriores al campo tag).
//
//   node scripts/generarTagsJugadores.js            # solo muestra lo que haría (no escribe)
//   node scripts/generarTagsJugadores.js --commit   # escribe en la base de MONGO_URI
//
// Lee MONGO_URI del entorno. Nunca corras --commit contra producción sin confirmación:
// modifica documentos reales. Orden: por createdAt, así la ficha más antigua se queda
// con el tag base (sofia.gonzalez) y las siguientes reciben sofia.gonzalez2, 3...
import 'dotenv/config';
import mongoose from 'mongoose';
import Jugador from '../src/models/Jugador/Jugador.js';
import { generarTagLibre } from '../src/utils/tagJugador.js';

const COMMIT = process.argv.includes('--commit');

const main = async () => {
  if (!process.env.MONGO_URI) {
    console.error('Falta MONGO_URI en el entorno.');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);

  const pendientes = await Jugador.find({ tag: { $exists: false } })
    .sort({ createdAt: 1, _id: 1 })
    .select('nombre')
    .lean();

  // Tags ya asignados en esta corrida (en modo prueba no se guardan, hay que recordarlos).
  const usados = new Set();
  const existe = async (t) => usados.has(t) || !!(await Jugador.exists({ tag: t }));

  console.log(`${pendientes.length} fichas sin tag. Modo: ${COMMIT ? 'COMMIT (escribe)' : 'PRUEBA (no escribe)'}`);

  for (const j of pendientes) {
    const tag = await generarTagLibre(j.nombre, existe);
    usados.add(tag);
    console.log(`  ${j._id}  ${j.nombre}  →  ${tag}`);
    if (COMMIT) {
      await Jugador.updateOne({ _id: j._id, tag: { $exists: false } }, { $set: { tag } });
    }
  }

  console.log(COMMIT ? 'Listo.' : 'Prueba terminada. Volvé a correr con --commit para escribir.');
  await mongoose.disconnect();
};

main().catch(async (err) => {
  console.error('Error:', err.message);
  await mongoose.disconnect();
  process.exit(1);
});
