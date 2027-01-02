import mongoose from 'mongoose';
const { Schema, model } = mongoose;

/**
 * Alguien que quiere empezar a jugar y dejó sus datos en Public (/quiero-jugar), sin cuenta.
 * El teléfono es privado: sólo lo ve el admin de Overtime, que lo conecta con un lugar.
 */
export const ESTADOS_PEDIDO = ['nuevo', 'contactado', 'derivado', 'vino', 'volvio', 'no_vino'];
export const ORIGENES = ['amigo', 'redes', 'buscador', 'otro'];
export const EXPERIENCIAS = ['nunca', 'alguna_vez', 'juego'];

/** A qué quiere ir y cuándo, como estaba al pedirlo: si después la cambian, el pedido no miente. */
const actividadPedidaSchema = new Schema({
  id: { type: Schema.Types.ObjectId, required: true }, // de una Actividad o de una ActividadRecurrente
  nombre: { type: String, required: true },
  dia: { type: String, required: true }, // 'YYYY-MM-DD'
  horaInicio: { type: String, required: true },
  organiza: { type: String, default: '' },
}, { _id: false, id: false });

const pedidoJugarSchema = new Schema({
  nombre: { type: String, required: true, trim: true, maxlength: 80 },
  telefono: { type: String, required: true, trim: true, maxlength: 30 },
  zona: { type: String, trim: true, maxlength: 120, default: '' }, // vacía si eligió una actividad
  actividad: { type: actividadPedidaSchema, default: null },
  experiencia: { type: String, enum: EXPERIENCIAS, required: true },
  dias: { type: String, trim: true, maxlength: 200, default: '' },
  sede: { type: Schema.Types.ObjectId, ref: 'Sede', default: null }, // desde qué sede lo pidió
  origen: { type: String, enum: [...ORIGENES, ''], default: '' }, // cómo nos encontró; '' = no contestó
  estado: { type: String, enum: ESTADOS_PEDIDO, default: 'nuevo' },
  nota: { type: String, trim: true, maxlength: 500, default: '' }, // a dónde se lo mandó
}, { timestamps: true });

pedidoJugarSchema.index({ estado: 1, createdAt: -1 });

export default model('PedidoJugar', pedidoJugarSchema);
