import mongoose from 'mongoose';

// Lo que la gente llama "la competencia" (el Nacional, el Mundial). Engloba a las `Competencia`, que
// son sus categorías (Foam Femenino, Cloth Mixto…): cada una sigue teniendo sus equipos, su tabla y
// su campeón. Una Competencia sin `certamen` se muestra sola.
const certamenSchema = new mongoose.Schema({
  nombre: { type: String, required: true, trim: true, maxlength: 120 },
  descripcion: { type: String, trim: true, maxlength: 2000, default: '' },
  tipo: { type: String, enum: ['liga', 'torneo', 'otro'], default: 'otro' },
  foto: { type: String, default: null },
  organizacion: { type: mongoose.Schema.Types.ObjectId, ref: 'Organizacion', required: true },
  creadoPor: { type: String, ref: 'Usuario', required: true },
}, { timestamps: true });

certamenSchema.index({ organizacion: 1, nombre: 1 }, { unique: true, collation: { locale: 'es', strength: 2 } });

export default mongoose.model('Certamen', certamenSchema);
