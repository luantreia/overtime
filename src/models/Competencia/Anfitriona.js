import mongoose from 'mongoose';
const { Schema, model } = mongoose;

/**
 * Anfitriona - una organización que recibe una edición de otra ("el Nacional 2027 lo organiza
 * Córdoba"). La nombra la dueña y vale cuando la otra acepta. Mientras la edición está abierta opera
 * sus partidos; después queda como historial. Qué puede hacer: services/anfitrionaService.js.
 */
export const ESTADOS_ANFITRIONA = ['pendiente', 'activa', 'rechazada', 'cancelada', 'vencida', 'terminada'];

const anfitrionaSchema = new Schema({
  // Exactamente una de las dos: la edición entera, o la temporada de una competencia suelta.
  edicion: { type: Schema.Types.ObjectId, ref: 'Edicion', default: null },
  temporada: { type: Schema.Types.ObjectId, ref: 'Temporada', default: null },
  // La que la nombra y la que recibe.
  duenia: { type: Schema.Types.ObjectId, ref: 'Organizacion', required: true },
  anfitriona: { type: Schema.Types.ObjectId, ref: 'Organizacion', required: true },

  estado: { type: String, enum: ESTADOS_ANFITRIONA, default: 'pendiente' },
  pedidaPor: { type: String, ref: 'Usuario', required: true },
  vence: { type: Date, required: true },
  respondidaPor: { type: String, ref: 'Usuario', default: null },
  respondidaEn: { type: Date, default: null },
  terminadaPor: { type: String, ref: 'Usuario', default: null },
  terminadaEn: { type: Date, default: null },

  // Como en Afiliacion: una sola pendiente o activa por par.
  clave: { type: String, required: true },
  vigente: { type: Boolean, default: true },
}, { timestamps: true });

anfitrionaSchema.pre('validate', function (next) {
  if (!!this.edicion === !!this.temporada) return next(new Error('Una anfitriona es de una edición o de una temporada'));
  this.clave = `${this.edicion ?? this.temporada}:${this.anfitriona}`;
  this.vigente = ['pendiente', 'activa'].includes(this.estado);
  return next();
});

anfitrionaSchema.index({ clave: 1 }, { unique: true, partialFilterExpression: { vigente: true } });
anfitrionaSchema.index({ edicion: 1, estado: 1 });
anfitrionaSchema.index({ temporada: 1, estado: 1 });
anfitrionaSchema.index({ anfitriona: 1, estado: 1 });

export default model('Anfitriona', anfitrionaSchema);
