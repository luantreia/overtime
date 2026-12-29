import mongoose from 'mongoose';
const { Schema } = mongoose;

/**
 * Reproducciones y me gusta de Overtime TV. `item` es el `_id` con el que la TV conoce al video:
 * el del partido (todas sus cámaras y partes suman juntas) o el del Video si es suelto.
 * Las reglas de conteo están en services/interaccionTvService.js.
 */
const item = { type: Schema.Types.ObjectId, required: true };

/** Total público de reproducciones de un item (on demand + programación de los canales). */
const reproduccionesTvSchema = new Schema(
  { item: { ...item, unique: true }, total: { type: Number, default: 0, min: 0 } },
  { versionKey: false },
);

/**
 * "Esta persona ya contó hoy": sólo sirve para no sumar dos veces y se borra a los dos días, así
 * que no queda un historial de qué mira cada uno. `persona`: `u:<uid>` o `n:<id del navegador>`.
 */
const vistaTvSchema = new Schema(
  {
    item,
    persona: { type: String, required: true },
    dia: { type: String, required: true }, // 'YYYY-MM-DD' en hora argentina
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);
vistaTvSchema.index({ item: 1, persona: 1, dia: 1 }, { unique: true });
vistaTvSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 2 });

/** Un me gusta por cuenta e item. Sacarlo borra el documento. */
const meGustaTvSchema = new Schema(
  {
    item,
    usuario: { type: String, ref: 'Usuario', required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);
meGustaTvSchema.index({ item: 1, usuario: 1 }, { unique: true });
meGustaTvSchema.index({ usuario: 1, createdAt: -1 });

export const ReproduccionesTv = mongoose.models.ReproduccionesTv || mongoose.model('ReproduccionesTv', reproduccionesTvSchema);
export const VistaTv = mongoose.models.VistaTv || mongoose.model('VistaTv', vistaTvSchema);
export const MeGustaTv = mongoose.models.MeGustaTv || mongoose.model('MeGustaTv', meGustaTvSchema);
