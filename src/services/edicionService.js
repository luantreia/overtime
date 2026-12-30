// services/edicionService.js
//
// A qué edición de su certamen pertenece una temporada: la que se llama igual. Así "2027" de Foam
// Masculino y "2027" de Cloth Mixto son el mismo Nacional 2027, sin que nadie lo tenga que elegir.
import mongoose from 'mongoose';
import Anfitriona from '../models/Competencia/Anfitriona.js';
import Edicion from '../models/Competencia/Edicion.js';

const sinDistinguirMayusculas = { locale: 'es', strength: 2 };

export async function edicionPara({ temporada, certamenId, session = null }) {
  if (!certamenId) return null;
  const donde = { certamen: certamenId, nombre: temporada.nombre };
  const existente = await Edicion.findOne(donde).collation(sinDistinguirMayusculas).session(session);
  if (existente) return existente._id;

  // Cambió de nombre y era la única de su edición: se renombra la edición, no se abre otra.
  const actual = temporada.edicion && await Edicion.findOne({ _id: temporada.edicion, certamen: certamenId }).session(session);
  if (actual && !(await mongoose.model('Temporada').exists({ edicion: actual._id, _id: { $ne: temporada._id } }).session(session))) {
    actual.nombre = temporada.nombre;
    await actual.save({ session });
    return actual._id;
  }
  const nueva = await Edicion.findOneAndUpdate(donde, { $setOnInsert: donde }, {
    upsert: true, new: true, collation: sinDistinguirMayusculas, session,
  });
  // Se renombra de a una categoría: la primera abre la edición nueva y las demás la siguen. Que no
  // se pierda en el camino quién la recibe.
  if (actual) {
    for (const a of await Anfitriona.find({ edicion: actual._id, estado: 'activa' }).session(session).lean()) {
      const { duenia, anfitriona, pedidaPor, vence, respondidaPor, respondidaEn } = a;
      const clave = `${nueva._id}:${anfitriona}`;
      await Anfitriona.updateOne({ clave, vigente: true }, { $setOnInsert: {
        edicion: nueva._id, temporada: null, duenia, anfitriona, estado: 'activa', pedidaPor, vence, respondidaPor, respondidaEn,
      } }, { upsert: true, session });
    }
  }
  return nueva._id;
}
