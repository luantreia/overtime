import mongoose from 'mongoose';
const { Schema, model } = mongoose;

/** NotasRival - lo que un equipo sabe de otro. Privado de su staff. */
const texto = { type: String, trim: true, default: '', maxlength: 500 };
const notasRivalSchema = new Schema(
  {
    equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', required: true },
    rival: { type: Schema.Types.ObjectId, ref: 'Equipo', required: true },
    jugadorPeligroso: texto,
    openingRush: texto,
    estilo: { type: String, enum: ['contraataque', 'posesion', 'mixto', null], default: null },
    notas: { type: String, trim: true, default: '', maxlength: 2000 },
  },
  { timestamps: true }
);

notasRivalSchema.index({ equipo: 1, rival: 1 }, { unique: true });

export default model('NotasRival', notasRivalSchema);
