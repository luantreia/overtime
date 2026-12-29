import mongoose from 'mongoose';
const { Schema, model } = mongoose;

const equipoSchema = new Schema({
  nombre: { type: String, required: true },
  escudo: { type: String },
  foto: { type: String },
  colores: { type: [String], default: [] }, // Ej: ['#75AADB', '#FFFFFF']

  fechaFormacion: { type: Date },
  fechaDisolucion: { type: Date },

  tipo: {
    type: String,
    enum: ['club', 'seleccion', 'academia', 'otro'],
    default: 'club',
  },
  esSeleccionNacional: { type: Boolean, default: false },
  pais: { type: String, default: '' }, // ISO: "ARG", "BRA", etc.

  descripcion: { type: String, default: '' },
  sitioWeb: { type: String, default: '' },

  redesSociales: {
    instagram: { type: String, default: '' },
    facebook: { type: String, default: '' },
    twitter: { type: String, default: '' },
    tiktok: { type: String, default: '' },
    youtube: { type: String, default: '' },
  },

  // Verificacion: un equipo creado por un DT desde su propio panel nace sin verificar.
  // Opera e inscribe sin restricciones: queda verificado solo cuando una liga lo acepta
  // (services/reconocerEquiposService.js), sin que intervenga un admin de Overtime.
  verificado: { type: Boolean, default: false, index: true },
  verificadoPor: { type: String, ref: 'Usuario', default: null },
  verificadoEn: { type: Date, default: null },
  // Pedido de verificación: el DT deja cómo contactarlo y un Super Admin lo revisa desde Admin.
  // El contacto es PRIVADO: `select: false` lo saca de todas las consultas salvo que se pida
  // explícitamente con '+contactoVerificacion' (sólo GET /equipos/verificaciones-pendientes).
  contactoVerificacion: {
    type: new Schema({
      email: { type: String, default: '' },
      whatsapp: { type: String, default: '' },
      instagram: { type: String, default: '' },
      otro: { type: String, default: '' },
    }, { _id: false }),
    select: false,
    default: undefined,
  },
  verificacionSolicitadaEn: { type: Date, default: null },

  creadoPor: { type: String, ref: 'Usuario', required: true },
  administradores: [{ type: String, ref: 'Usuario' }],
}, { timestamps: true });

export default model('Equipo', equipoSchema);
