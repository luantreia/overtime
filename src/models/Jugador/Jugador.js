import mongoose from 'mongoose';
import { tagValido, generarTagLibre } from '../../utils/tagJugador.js';
const { Schema, model } = mongoose;

/** Jugador **/
const jugadorSchema = new Schema({
  nombre: { type: String, required: true },
  // Identificador único (como un nombre de usuario). El nombre puede repetirse; el tag no.
  // Se genera solo al guardar si no viene. Ver utils/tagJugador.js.
  tag: {
    type: String,
    trim: true,
    lowercase: true,
    validate: { validator: (v) => v == null || tagValido(v), message: 'Tag inválido: 3 a 24 caracteres, letras, números, punto o guion bajo' },
  },
  alias: { type: String },
  genero: { type: String, enum: ['masculino', 'femenino', 'otro'], default: 'otro' },
  foto: { type: String },
  nacionalidad: { type: String, default: '' },

  // Vínculo con el Usuario (Dueño del perfil)
  userId: { type: String, ref: 'Usuario', default: null },
  perfilReclamado: { type: Boolean, default: false },

  creadoPor: { type: String, ref: 'Usuario', required: true },
  administradores: [{ type: String, ref: 'Usuario' }],
}, { timestamps: true });

// Sparse: las fichas viejas no tienen tag hasta correr scripts/generarTagsJugadores.js.
jugadorSchema.index({ tag: 1 }, { unique: true, sparse: true });

// Genera el tag al crear, si no viene. Cubre todos los caminos de alta.
jugadorSchema.pre('validate', async function() {
  if (this.tag || !this.nombre) return;
  const Jugador = this.constructor;
  this.tag = await generarTagLibre(this.nombre, async (candidato) =>
    !!(await Jugador.exists({ tag: candidato, _id: { $ne: this._id } }))
  );
});

// Hay fichas viejas con la fecha de nacimiento guardada. Ya no es un campo del modelo, pero Mongo
// la devuelve igual y las fichas son públicas: no sale en ninguna consulta, tampoco al popular.
// (Con una selección que enumera campos ya queda afuera, y Mongo no deja mezclar las dos formas.)
jugadorSchema.pre(['find', 'findOne', 'findOneAndUpdate'], function() {
  if (!this.selectedInclusively()) this.select('-fechaNacimiento');
});

// Eliminar JugadorEquipo al borrar jugador
jugadorSchema.pre('remove', async function(next) {
  await model('JugadorEquipo').deleteMany({ jugador: this._id });
  next();
});

jugadorSchema.set('toJSON', { virtuals: true });
jugadorSchema.set('toObject', { virtuals: true });

export default model('Jugador', jugadorSchema);