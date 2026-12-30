import mongoose from 'mongoose';
const { Schema, model } = mongoose;

/**
 * Lo que responde cada equipo sobre el resultado de un partido de competencia.
 *
 * Va aparte de Partido a propósito: `GET /partidos` es público y un reclamo es entre las partes.
 * El resultado cuenta desde que se carga; esto sólo registra si alguien no está de acuerdo.
 */
const respuestaSchema = new Schema({
  equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', required: true },
  estado: { type: String, enum: ['pendiente', 'confirmado', 'reclamado'], default: 'pendiente' },
  motivo: { type: String, trim: true, maxlength: 500, default: '' },
  por: { type: String, ref: 'Usuario', default: null },
  en: { type: Date, default: null },
}, { _id: false });

const confirmacionResultadoSchema = new Schema({
  partido: { type: Schema.Types.ObjectId, ref: 'Partido', required: true, unique: true },
  competencia: { type: Schema.Types.ObjectId, ref: 'Competencia', required: true, index: true },
  // El resultado sobre el que se responde: si cambia, las respuestas dejan de valer.
  marcadorLocal: { type: Number, required: true },
  marcadorVisitante: { type: Number, required: true },
  local: { type: respuestaSchema, required: true },
  visitante: { type: respuestaSchema, required: true },
  // Pasado este momento sin reclamos, el resultado queda firme.
  vence: { type: Date, required: true },
  resolucion: {
    type: new Schema({
      accion: { type: String, enum: ['mantenido', 'corregido'], required: true },
      nota: { type: String, trim: true, maxlength: 500, default: '' },
      por: { type: String, ref: 'Usuario', default: null },
      en: { type: Date, default: Date.now },
    }, { _id: false }),
    default: null,
  },
}, { timestamps: true });

confirmacionResultadoSchema.index({ 'local.equipo': 1, vence: -1 });
confirmacionResultadoSchema.index({ 'visitante.equipo': 1, vence: -1 });

export default model('ConfirmacionResultado', confirmacionResultadoSchema);
