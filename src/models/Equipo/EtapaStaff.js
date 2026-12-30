import mongoose from 'mongoose';
import { TEAM_MEMBER_ROLE_VALUES } from '../../constants/teamPermissions.js';

const { Schema, model } = mongoose;

/**
 * Un período de alguien en el cuerpo técnico de un equipo. Va aparte de MiembroEquipo porque ese
 * registro es el permiso y se borra cuando la persona se va; esto es la historia y queda.
 * Lo escribe services/etapasStaffService.js desde los hooks de MiembroEquipo.
 */
const etapaStaffSchema = new Schema({
  equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', required: true },
  usuarioId: { type: String, ref: 'Usuario', required: true },
  rol: { type: String, enum: TEAM_MEMBER_ROLE_VALUES, required: true },
  desde: { type: Date, required: true },
  /** null: sigue en el cargo. */
  hasta: { type: Date, default: null },
}, { timestamps: true });

etapaStaffSchema.index({ usuarioId: 1, equipo: 1 });
// Una sola etapa abierta por cargo.
etapaStaffSchema.index({ equipo: 1, usuarioId: 1, rol: 1 }, { unique: true, partialFilterExpression: { hasta: { $type: 'null' } } });

export default model('EtapaStaff', etapaStaffSchema);
