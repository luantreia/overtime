import mongoose from 'mongoose';
const { Schema, model } = mongoose;

const puntaje = { type: Number, min: 1, max: 5, default: null };

/**
 * EvaluacionTecnica - la mirada del DT sobre un jugador, de 1 a 5 en cada fundamento.
 *
 * Aparte de ResultadoTest: aquello se mide con cinta o cronómetro, esto es una opinión y no tiene
 * que mezclarse con mediciones. `null` es "no lo evalué", no un cero. Privada del staff.
 */
const evaluacionTecnicaSchema = new Schema(
  {
    equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', required: true },
    jugador: { type: Schema.Types.ObjectId, ref: 'Jugador', required: true },
    /** Día a medianoche UTC (ver utils/diaSuelto.js). */
    fecha: { type: Date, required: true },
    tiro: puntaje,
    atrape: puntaje,
    bloqueo: puntaje,
    esquive: puntaje,
    lectura: puntaje,
    notas: { type: String, trim: true, default: '', maxlength: 500 },
    creadoPor: { type: String, ref: 'Usuario', required: true },
  },
  { timestamps: true }
);

evaluacionTecnicaSchema.index({ equipo: 1, jugador: 1, fecha: 1 }, { unique: true });

export default model('EvaluacionTecnica', evaluacionTecnicaSchema);
