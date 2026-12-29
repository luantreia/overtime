import mongoose from 'mongoose';
const { Schema, model } = mongoose;

/**
 * EstadoFisico - el semáforo de un jugador en un día: verde, amarillo (con molestias) o rojo.
 *
 * El vigente es el último cargado. Se guarda uno por día en vez de pisar un único valor para poder
 * ver cuándo empezó una molestia. Lo carga y lo ve sólo el staff, y no le impide nada a nadie.
 */
const estadoFisicoSchema = new Schema(
  {
    equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', required: true },
    jugador: { type: Schema.Types.ObjectId, ref: 'Jugador', required: true },
    /** Día a medianoche UTC (ver utils/diaSuelto.js). */
    fecha: { type: Date, required: true },
    nivel: { type: String, enum: ['verde', 'amarillo', 'rojo'], required: true },
    nota: { type: String, trim: true, default: '', maxlength: 200 },
    creadoPor: { type: String, ref: 'Usuario', required: true },
  },
  { timestamps: true }
);

estadoFisicoSchema.index({ equipo: 1, jugador: 1, fecha: -1 }, { unique: true });

export default model('EstadoFisico', estadoFisicoSchema);
