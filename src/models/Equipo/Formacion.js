import mongoose from 'mongoose';
const { Schema, model } = mongoose;

/** Formacion - seis jugadores con nombre («apertura agresiva»). Privada del staff. */
const formacionSchema = new Schema(
  {
    equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', required: true, index: true },
    nombre: { type: String, required: true, trim: true, maxlength: 80 },
    jugadores: [{ type: Schema.Types.ObjectId, ref: 'Jugador' }],
    notas: { type: String, trim: true, default: '', maxlength: 500 },
    creadoPor: { type: String, ref: 'Usuario', required: true },
  },
  { timestamps: true }
);

export default model('Formacion', formacionSchema);
