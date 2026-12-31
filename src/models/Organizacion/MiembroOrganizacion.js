// models/Organizacion/MiembroOrganizacion.js
import mongoose from 'mongoose';
import { ORG_MEMBER_ROLE_VALUES } from '../../constants/orgPermissions.js';
import { sincronizarRoles } from '../../utils/rolesDeMiembro.js';

const miembroOrganizacionSchema = new mongoose.Schema({
  organizacion: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Organizacion', 
    required: true 
  },
  usuarioId: { 
    type: String, 
    ref: 'Usuario', 
    required: true 
  },
  rol: { 
    type: String, 
    enum: ORG_MEMBER_ROLE_VALUES,
    required: true 
  },
  // Todos los roles de la persona; `rol` es el primero (ver utils/rolesDeMiembro.js).
  roles: [{ type: String, enum: ORG_MEMBER_ROLE_VALUES }],
  permisos: [{ 
    type: String 
  }], // Permisos extra
  // 'postulado': se ofreció para arbitrar y la organización todavía no contestó. No es parte del staff.
  estado: { 
    type: String, 
    enum: ['activo', 'suspendido', 'inactivo', 'postulado'], 
    default: 'activo' 
  },
  notas: { 
    type: String 
  },
  creadoPor: { 
    type: String, 
    ref: 'Usuario', 
    required: true 
  }
}, { 
  timestamps: true 
});

miembroOrganizacionSchema.pre('validate', function(next) {
  sincronizarRoles(this);
  next();
});

// Índices únicos y compuestos
miembroOrganizacionSchema.index({ organizacion: 1, usuarioId: 1 }, { unique: true });
miembroOrganizacionSchema.index({ organizacion: 1, estado: 1 });
miembroOrganizacionSchema.index({ organizacion: 1, rol: 1 });

export default mongoose.model('MiembroOrganizacion', miembroOrganizacionSchema);
