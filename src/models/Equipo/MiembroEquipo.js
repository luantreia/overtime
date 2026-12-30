import mongoose from 'mongoose';
import {
  TEAM_MEMBER_ROLE_VALUES,
  TEAM_PERMISSION_VALUES,
  mergePermissions,
} from '../../constants/teamPermissions.js';
import { sincronizarEtapas } from '../../services/etapasStaffService.js';
import { sincronizarRoles } from '../../utils/rolesDeMiembro.js';

const { Schema, model } = mongoose;

const miembroEquipoSchema = new Schema({
  equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', required: true, index: true },
  usuarioId: { type: String, ref: 'Usuario', required: true, index: true },

  rol: {
    type: String,
    enum: TEAM_MEMBER_ROLE_VALUES,
    default: 'otro',
    required: true,
  },
  // Todos los roles de la persona; `rol` es el primero (ver utils/rolesDeMiembro.js).
  roles: [{ type: String, enum: TEAM_MEMBER_ROLE_VALUES }],

  permisos: [{
    type: String,
    enum: TEAM_PERMISSION_VALUES,
  }],

  estado: {
    type: String,
    enum: ['invitado', 'activo', 'suspendido', 'inactivo'],
    default: 'activo',
    index: true,
  },

  notas: { type: String, default: '' },

  creadoPor: { type: String, ref: 'Usuario', required: true },
  actualizadoPor: { type: String, ref: 'Usuario' },
}, { timestamps: true });

miembroEquipoSchema.index({ equipo: 1, usuarioId: 1 }, { unique: true });

miembroEquipoSchema.pre('validate', function(next) {
  sincronizarRoles(this);
  this.permisos = mergePermissions(this.roles, this.permisos || []);
  next();
});

// La historia (EtapaStaff) sigue a los roles, venga el cambio de donde venga.
miembroEquipoSchema.pre('save', async function() {
  if (!this.isNew && !['rol', 'roles', 'estado'].some((c) => this.isModified(c))) return;
  const session = this.$session();
  const antes = this.isNew ? null : await this.constructor.findById(this._id).session(session).lean();
  await sincronizarEtapas({ antes, ahora: this, session });
});
miembroEquipoSchema.post('findOneAndDelete', async function(doc) {
  if (doc) await sincronizarEtapas({ antes: doc, ahora: null, session: this.getOptions().session ?? null });
});

export default model('MiembroEquipo', miembroEquipoSchema);
