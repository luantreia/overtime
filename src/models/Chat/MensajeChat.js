import mongoose from 'mongoose';
const { Schema } = mongoose;

/**
 * Mensaje de chat público. Hoy sólo lo usa Overtime TV.
 *
 * `sala`: `canal:<_id de CanalTv>` (uno por canal; va el _id porque el slug se puede editar),
 * `tv` (la vista "Todo", que no es un canal) o `vivo:<videoId de YouTube>` (uno por transmisión:
 * la misma se ve desde varios canales y así toda esa gente cae en la misma charla).
 * On demand, `video:<_id del partido, o del Video si es suelto>`: comentarios de esa grabación.
 *
 * Modera la comunidad: el estado sale de cuántas cuentas distintas lo reportaron
 * (ver services/chatService.js). `borrado` no se le manda nunca más a nadie; el documento queda
 * hasta que vence por si hay que revisar un abuso de los reportes.
 */
export const RX_SALA_CHAT = /^(tv|canal:[a-f0-9]{24}|video:[a-f0-9]{24}|vivo:[\w-]{11})$/;
export const LARGO_MAXIMO_CHAT = 300;

const mensajeChatSchema = new Schema(
  {
    sala: { type: String, required: true, match: RX_SALA_CHAT },
    /** uid de la cuenta. No se expone: el chat muestra sólo `nombre`. */
    usuario: { type: String, ref: 'Usuario', required: true },
    /** Nombre al momento de escribir. */
    nombre: { type: String, required: true, trim: true },
    texto: { type: String, required: true, trim: true, maxlength: LARGO_MAXIMO_CHAT },
    /** uids de quienes lo reportaron, sin repetir. No se expone. */
    reportes: { type: [String], default: [] },
    estado: { type: String, enum: ['visible', 'reportado', 'borrado'], default: 'visible' },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);

mensajeChatSchema.index({ sala: 1, createdAt: -1 });
mensajeChatSchema.index({ usuario: 1, createdAt: -1 });
// Es una charla, no un archivo: se borra sola a los 30 días.
mensajeChatSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

export default mongoose.models.MensajeChat || mongoose.model('MensajeChat', mensajeChatSchema);
