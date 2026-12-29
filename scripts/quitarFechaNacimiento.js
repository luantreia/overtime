// Borra el campo fechaNacimiento de las fichas de jugador que lo tienen.
// Ya no lo usa ni el backend ni los frontends (ver DECISIONES.md, fecha de nacimiento).
//
//   node scripts/quitarFechaNacimiento.js            # solo cuenta (no escribe)
//   node scripts/quitarFechaNacimiento.js --commit   # escribe en la base de MONGO_URI
//
// Es irreversible: la fecha se pierde. Por eso la prueba es el modo por defecto.
import 'dotenv/config';
import mongoose from 'mongoose';

const COMMIT = process.argv.includes('--commit');

const main = async () => {
  if (!process.env.MONGO_URI) {
    console.error('Falta MONGO_URI en el entorno.');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);
  // Mongoose pluraliza el modelo Jugador como "jugadors".
  const coleccion = mongoose.connection.db.collection('jugadors');
  const filtro = { fechaNacimiento: { $exists: true } };

  const cantidad = await coleccion.countDocuments(filtro);
  console.log(`${cantidad} fichas con fechaNacimiento. Modo: ${COMMIT ? 'COMMIT (escribe)' : 'PRUEBA (no escribe)'}`);

  if (COMMIT && cantidad > 0) {
    const r = await coleccion.updateMany(filtro, { $unset: { fechaNacimiento: '' } });
    console.log(`Campo quitado en ${r.modifiedCount} fichas.`);
  }

  console.log(COMMIT ? 'Listo.' : 'Prueba terminada. Volvé a correr con --commit para escribir.');
  await mongoose.disconnect();
};

main().catch(async (err) => {
  console.error('Error:', err.message);
  await mongoose.disconnect();
  process.exit(1);
});
