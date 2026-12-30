import mongoose from 'mongoose';
const { Schema } = mongoose;

/**
 * Una cuenta reporta una organización nueva (una vez). Quién reportó no se expone nunca.
 * Qué pasa con los reportes: ver services/reconocimientoService.js.
 */
export const MOTIVOS_REPORTE = ['se-hace-pasar', 'no-existe', 'contenido'];

const reporteOrganizacionSchema = new Schema(
  {
    organizacion: { type: Schema.Types.ObjectId, ref: 'Organizacion', required: true },
    usuario: { type: String, ref: 'Usuario', required: true },
    motivo: { type: String, enum: MOTIVOS_REPORTE, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);
reporteOrganizacionSchema.index({ organizacion: 1, usuario: 1 }, { unique: true });

export default mongoose.models.ReporteOrganizacion || mongoose.model('ReporteOrganizacion', reporteOrganizacionSchema);
