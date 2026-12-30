// Reemplaza el email guardado en `creadoPor` por el id de la cuenta que tiene ese email.
// `creadoPor` es obligatorio: así se va el email y se conserva quién hizo la carga.
//
//   node scripts/quitarEmailsCreadoPor.js            # solo cuenta (no escribe)
//   node scripts/quitarEmailsCreadoPor.js --commit   # escribe en la base de MONGO_URI
//
// Nunca imprime los emails. Los que no tengan cuenta se informan y no se tocan.
import 'dotenv/config';
import mongoose from 'mongoose';

const COMMIT = process.argv.includes('--commit');
const COLECCIONES = ['jugadorpartidos', 'partidos', 'setpartidos'];

const limpiar = async (db, nombre) => {
  const coleccion = db.collection(nombre);
  const contar = () => coleccion.countDocuments({ creadoPor: /@/ });

  console.log(`${await contar()} registros de ${nombre} con un email.`);
  for (const email of await coleccion.distinct('creadoPor', { creadoPor: /@/ })) {
    const cuentas = await db.collection('usuarios').find({ email: email.trim().toLowerCase() }).project({ _id: 1 }).toArray();
    const cantidad = await coleccion.countDocuments({ creadoPor: email });
    if (cuentas.length !== 1) {
      console.log(`- ${cantidad} registros sin una cuenta única: no se tocan.`);
    } else if (COMMIT) {
      const r = await coleccion.updateMany({ creadoPor: email }, { $set: { creadoPor: String(cuentas[0]._id) } });
      console.log(`- ${r.modifiedCount} de ${cantidad} pasados al id de su cuenta.`);
    } else {
      console.log(`- ${cantidad} registros pasarían al id de su cuenta.`);
    }
  }
  console.log(`Quedan ${await contar()} con email.`);
};

const main = async () => {
  if (!process.env.MONGO_URI) {
    console.error('Falta MONGO_URI en el entorno.');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);
  console.log(`Modo: ${COMMIT ? 'COMMIT (escribe)' : 'PRUEBA (no escribe)'}`);
  for (const nombre of COLECCIONES) await limpiar(mongoose.connection.db, nombre);
  await mongoose.disconnect();
};

main().catch(async (err) => {
  console.error('Error:', err.message);
  await mongoose.disconnect();
  process.exit(1);
});
