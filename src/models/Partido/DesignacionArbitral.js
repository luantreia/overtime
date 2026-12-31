import mongoose from 'mongoose';
import { CUERPO_ARBITRAL } from '../../constants/matchPermissions.js';

const { Schema, model } = mongoose;

export const puestoArbitralSchema = new Schema({
  rol: { type: String, enum: Object.keys(CUERPO_ARBITRAL), required: true },
  cantidad: { type: Number, required: true, min: 1, max: 4 },
}, { _id: false });

/**
 * Un equipo que tiene que poner gente para arbitrar un partido que no juega. Dice cuántos y de qué
 * puesto; quiénes son lo decide el equipo, y cada persona es una AsignacionPartido con `equipo`.
 */
const designacionArbitralSchema = new Schema({
  partido: { type: Schema.Types.ObjectId, ref: 'Partido', required: true },
  equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', required: true, index: true },
  puestos: { type: [puestoArbitralSchema], required: true },
  // Un sorteo nuevo sólo pisa lo que salió de otro sorteo.
  origen: { type: String, enum: ['manual', 'sorteo'], default: 'manual' },
  creadoPor: { type: String, ref: 'Usuario', required: true },
}, { timestamps: true });

designacionArbitralSchema.index({ partido: 1, equipo: 1 }, { unique: true });

export default model('DesignacionArbitral', designacionArbitralSchema);
