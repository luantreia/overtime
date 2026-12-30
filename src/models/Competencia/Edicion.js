import mongoose from 'mongoose';

// Cada vez que se juega un certamen ("Nacional 2026"): junta las `Temporada` de sus categorías. Las
// fechas y los campeones salen de ellas. Se crea sola, por el nombre (ver services/edicionService.js).
const edicionSchema = new mongoose.Schema({
  certamen: { type: mongoose.Schema.Types.ObjectId, ref: 'Certamen', required: true },
  nombre: { type: String, required: true, trim: true },
}, { timestamps: true });

edicionSchema.index({ certamen: 1, nombre: 1 }, { unique: true, collation: { locale: 'es', strength: 2 } });

export default mongoose.model('Edicion', edicionSchema);
