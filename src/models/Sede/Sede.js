import mongoose from 'mongoose';
const { Schema, model } = mongoose;

/**
 * Usos que el dueño de una sede le presta a otro equipo u organización.
 * - local:       jugar sus partidos de local acá.
 * - jornadas:    organizar jornadas de varios partidos (ej. una liga que usa la cancha de un club).
 * - eventos:     eventos puntuales.
 * - actividades: actividades propias (entrenamientos, recreativos, talleres, ranked).
 */
export const USOS_SEDE = ['local', 'jornadas', 'eventos', 'actividades'];

const compartidaConSchema = new Schema({
  tipo: { type: String, enum: ['equipo', 'organizacion'], required: true },
  equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', default: null },
  organizacion: { type: Schema.Types.ObjectId, ref: 'Organizacion', default: null },
  usos: [{ type: String, enum: USOS_SEDE }],
}, { _id: false });

const sedeSchema = new Schema({
  nombre: { type: String, required: true, trim: true },
  direccion: { type: String, trim: true, default: '' },
  coordenadas: {
    lat: { type: Number },
    lng: { type: Number },
  },
  canchas: [{ type: String, trim: true }],

  // Dueño opcional: una organización (club) O un equipo, nunca los dos. Un equipo sin organización
  // puede ser dueño de su cancha; que juegue una liga no hace a la liga dueña de la sede.
  // Ninguno = sede de terceros (no bloquea cargarla). Se reclama con la solicitud 'sede-reclamar'.
  organizacion: { type: Schema.Types.ObjectId, ref: 'Organizacion', default: null },
  equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', default: null },

  // Con quién comparte el dueño la sede y para qué (lo define un admin de la sede o del dueño).
  // Ej.: el club Morán (dueño) la comparte con el equipo Club Morán (local, actividades) y con la
  // liga de Buenos Aires (jornadas, eventos).
  compartidaCon: { type: [compartidaConSchema], default: [] },

  creadoPor: { type: String, ref: 'Usuario', required: true },
  administradores: [{ type: String, ref: 'Usuario' }],
}, { timestamps: true });

sedeSchema.pre('validate', function (next) {
  if (this.organizacion && this.equipo) {
    return next(new Error('Una sede tiene un solo dueño: una organización o un equipo, no los dos.'));
  }
  next();
});

sedeSchema.index({ equipo: 1 });
sedeSchema.index({ 'compartidaCon.equipo': 1 });
sedeSchema.index({ 'compartidaCon.organizacion': 1 });

export default model('Sede', sedeSchema);
