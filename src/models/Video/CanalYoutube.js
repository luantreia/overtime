import mongoose from 'mongoose';
import { RX_CANAL_YOUTUBE } from '../../services/vivoYoutubeService.js';
const { Schema } = mongoose;

/**
 * Canal de YouTube guardado en el catálogo (Overtime-Admin). Sirve para dos cosas:
 *  - importar videos suyos al catálogo eligiéndolos de una lista (routes/canalesYoutube.js);
 *  - elegirlo como fuente de vivos de un CanalTv (`CanalTv.fuentesYoutube`).
 */
const CanalYoutubeSchema = new Schema(
  {
    channelId: { type: String, required: true, unique: true, match: RX_CANAL_YOUTUBE },
    nombre: { type: String, trim: true, default: '' },
    /**
     * Sus transmisiones salen en el canal fijo "En vivo" de la TV sin atar la cuenta a ningún
     * canal temático. Cada transmisión se puede mandar además a un canal puntual
     * (`CanalTv.vivosAsignados`), y esa asignación muere con el vivo.
     */
    vivosEnTv: { type: Boolean, default: false },
    creadoPor: { type: String, ref: 'Usuario', default: null },
  },
  { timestamps: true },
);

export default mongoose.models.CanalYoutube || mongoose.model('CanalYoutube', CanalYoutubeSchema);
