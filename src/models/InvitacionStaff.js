import mongoose from 'mongoose';
import { ORG_STAFF_ROLES } from '../constants/orgPermissions.js';
import { TEAM_STAFF_ROLES } from '../constants/teamPermissions.js';

const { Schema, model } = mongoose;

/**
 * InvitacionStaff — link de un solo uso para sumarse al staff de un equipo o una organización.
 * Lo crea un admin y lo acepta quien lo abra con su cuenta, así no hace falta que ya la tenga.
 * Se guarda el hash del token: el link sólo se ve al crearlo.
 */
const invitacionStaffSchema = new Schema({
  tipo: { type: String, enum: ['equipo', 'organizacion'], required: true },
  entidad: { type: Schema.Types.ObjectId, required: true },
  admin: { type: Boolean, default: false },
  roles: [{ type: String, enum: [...new Set([...TEAM_STAFF_ROLES, ...ORG_STAFF_ROLES])] }],
  // Sólo para el organizador: qué competencias va a llevar.
  competencias: [{ type: Schema.Types.ObjectId, ref: 'Competencia' }],
  nota: { type: String, trim: true, maxlength: 80, default: '' }, // para quién es, así se reconoce en la lista
  tokenHash: { type: String, required: true, unique: true },
  creadoPor: { type: String, ref: 'Usuario', required: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
  usadoPor: { type: String, ref: 'Usuario', default: null },
}, { timestamps: true });

invitacionStaffSchema.index({ tipo: 1, entidad: 1, usedAt: 1 });
// Las viejas se borran solas un mes después de vencer.
invitacionStaffSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export default model('InvitacionStaff', invitacionStaffSchema);
