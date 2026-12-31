import mongoose from 'mongoose';
const { Schema } = mongoose;
import { RX_CANAL_YOUTUBE } from '../../services/vivoYoutubeService.js';

/**
 * Canal de Overtime TV. Lo administra el Super Admin (Overtime-Admin), salvo los que tienen
 * `organizacion`: ésos los arma cada una (ver services/canalOrganizacionService.js).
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
    /** Si sus transmisiones salen en el canal. */
    vivos: { type: Boolean, default: true },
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
    /** El canal propio de una organización. null = canal armado por el Super Admin. */
    organizacion: { type: Schema.Types.ObjectId, ref: 'Organizacion', default: null },
    /** Lo oculta el Super Admin; la organización no lo puede revertir (lo suyo es `activo`). */
    ocultoPorAdmin: { type: Boolean, default: false },
    /** Calculado: la organización llegó al mínimo de videos y no está fuera de los listados. */
    habilitado: { type: Boolean, default: false },
    /** Equipos afiliados y competencias propias que la organización sacó de su canal. */
    equiposExcluidos: [{ type: Schema.Types.ObjectId, ref: 'Equipo' }],
    competenciasExcluidas: [{ type: Schema.Types.ObjectId, ref: 'Competencia' }],
    /** Van primeros en la página del canal. */
    destacados: [{ type: Schema.Types.ObjectId, ref: 'Video' }],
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
