import mongoose from 'mongoose';

// Rating de un jugador en un cuarto del año ('2027-Q1'), global (competenciaId null) o dentro de
// una competencia. Va aparte de PlayerRating para no tocar sus índices únicos ni sus consultas.
// Es un dato derivado: se reconstruye entero con recalcularPeriodos (maintenanceService).
const RatingPeriodoSchema = new mongoose.Schema({
  playerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Jugador', required: true },
  competenciaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Competencia', default: null },
  periodo: { type: String, required: true, match: /^\d{4}-Q[1-4]$/ },
  modalidad: { type: String },
  categoria: { type: String },
  ratingInicial: { type: Number, default: 1500 },
  rating: { type: Number, default: 1500 },
  matchesPlayed: { type: Number, default: 0 },
  wins: { type: Number, default: 0 },
  losses: { type: Number, default: 0 },
  draws: { type: Number, default: 0 },
  lastDelta: { type: Number, default: 0 },
  // Qué sumó cada partido: evita aplicar dos veces el mismo y permite revertirlo.
  partidos: [{
    _id: false,
    partidoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Partido' },
    delta: Number,
    outcome: { type: String, enum: ['win', 'loss', 'draw'] },
  }],
}, { timestamps: true });

RatingPeriodoSchema.index({ playerId: 1, competenciaId: 1, modalidad: 1, categoria: 1, periodo: 1 }, { unique: true });
RatingPeriodoSchema.index({ competenciaId: 1, periodo: 1, modalidad: 1, categoria: 1, rating: -1 });
RatingPeriodoSchema.index({ 'partidos.partidoId': 1 });

export default mongoose.model('RatingPeriodo', RatingPeriodoSchema);
