import mongoose from 'mongoose';
const { Schema, model } = mongoose;

/** Ejercicio - un drill de la biblioteca del equipo, para armar sesiones. */
const ejercicioSchema = new Schema(
  {
    equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', required: true, index: true },
    nombre: { type: String, required: true, trim: true, maxlength: 100 },
    objetivo: {
      type: String,
      enum: ['tiro', 'atrape', 'bloqueo', 'esquive', 'transicion', 'opening_rush', 'fisico', 'otro'],
      default: 'otro',
    },
    minutos: { type: Number, min: 1, max: 180, default: 10 },
    descripcion: { type: String, trim: true, default: '', maxlength: 2000 },
    /** Se archiva en vez de borrarse: las sesiones que lo usaron lo siguen mostrando. */
    activo: { type: Boolean, default: true },
    creadoPor: { type: String, ref: 'Usuario', required: true },
  },
  { timestamps: true }
);

export default model('Ejercicio', ejercicioSchema);
