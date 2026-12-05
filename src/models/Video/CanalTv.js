import mongoose from 'mongoose';
const { Schema } = mongoose;
import { RX_CANAL_YOUTUBE } from '../../services/vivoYoutubeService.js';

/**
 * Canal de Overtime TV. Sólo lo administra el Super Admin (Overtime-Admin).
 *
 * Qué programa un canal = `videos` (elegidos a mano) ∪ los videos de las `competencias`
 * (se suman solos a medida que se cargan) ∪ los grabados importados de sus `fuentesYoutube`. Sólo entran videos con `enTv: true`.
 *
 * `fuentesYoutube`: canales de YouTube cuyas transmisiones en vivo se muestran en este canal
 * mientras están al aire (ver services/vivoYoutubeService.js). Atan la cuenta entera al canal:
 * sirven para cuentas de un solo tema. Para cuentas que transmiten de todo, ver
 * `CanalYoutube.vivosEnTv` + `vivosAsignados`.
 *
 * El slug `en-vivo` está reservado para el canal fijo "En vivo" que arma routes/tv.js.
 */
const fuenteYoutubeSchema = new Schema(
  {
    channelId: { type: String, required: true, match: RX_CANAL_YOUTUBE },
    nombre: { type: String, trim: true, default: '' },
  },
  { _id: false },
);

const CanalTvSchema = new Schema(
  {
    nombre: { type: String, required: true, trim: true },
    /** Lo que va en la URL de la TV: /tv?canal=<slug>. */
    slug: { type: String, required: true, trim: true, lowercase: true, unique: true, match: /^[a-z0-9-]+$/ },
    descripcion: { type: String, trim: true, default: '' },
    orden: { type: Number, default: 0 },
    activo: { type: Boolean, default: true },
    videos: [{ type: Schema.Types.ObjectId, ref: 'Video' }],
    competencias: [{ type: Schema.Types.ObjectId, ref: 'Competencia' }],
    fuentesYoutube: { type: [fuenteYoutubeSchema], default: [] },
    /**
     * Ids de video de YouTube de transmisiones puntuales (de cuentas con `CanalYoutube.vivosEnTv`)
     * mandadas a este canal. Atan esa transmisión, no la cuenta: cuando termina deja de
     * mostrarse, y los que ya no están al aire se limpian al asignar otra.
     */
    vivosAsignados: { type: [{ type: String, match: /^[\w-]{11}$/ }], default: [] },
  },
  { timestamps: true },
);

export default mongoose.models.CanalTv || mongoose.model('CanalTv', CanalTvSchema);
