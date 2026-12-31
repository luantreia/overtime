import mongoose from 'mongoose';
import { tramoCamaraSchema } from '../Partido/tiempoVideo.js';
import { RX_CANAL_YOUTUBE } from '../../services/vivoYoutubeService.js';
const { Schema } = mongoose;

/**
 * Catálogo de videos: la ÚNICA fuente de los videos de Overtime.
 *
 * Un video puede ser una cámara de un partido (`partido` + `orden`; orden 0 = cámara
 * principal) o un video suelto (highlights, clínicas, promos) con `partido: null`.
 *
 * `Partido.videos` y `Partido.videoUrl` son una PROYECCIÓN de esta colección que arma
 * services/videoCatalogoService.js (`proyectarEnPartido`): las apps los siguen leyendo como
 * siempre, pero nadie los escribe directo. Para cambiar videos, pasar por ese servicio.
 */
const VideoSchema = new Schema(
  {
    youtubeId: { type: String, required: true, trim: true, match: /^[\w-]{11}$/ },
    titulo: { type: String, trim: true, default: '' },
    /** "Cámara principal", "Cámara 2", "Tribuna"... (para cámaras de partido). */
    etiqueta: { type: String, trim: true, default: '' },
    /** Duración total en YouTube, en segundos. null si todavía no se conoce. */
    duracion: { type: Number, default: null, min: 0 },
    /** Segundo donde arranca lo útil (el `t=` del link). La TV programa desde acá. */
    inicio: { type: Number, default: 0, min: 0 },
    /** Alineación con el reloj del partido (ver tiempoVideo.js). */
    tramos: { type: [tramoCamaraSchema], default: [] },

    partido: { type: Schema.Types.ObjectId, ref: 'Partido', default: null },
    /** Posición entre las cámaras del partido. 0 = principal (la que ven la TV y la ficha). */
    orden: { type: Number, default: 0 },
    /**
     * Grabación cortada en varios videos (Parte 1, Parte 2...). Las partes de un partido forman UNA
     * cámara: comparten `orden`, la TV las encadena y el resto ve sólo la primera. Un partido tiene
     * a lo sumo una cámara en partes. null = video entero.
     */
    parte: { type: Number, default: null, min: 1 },
    competencia: { type: Schema.Types.ObjectId, ref: 'Competencia', default: null },
    organizacion: { type: Schema.Types.ObjectId, ref: 'Organizacion', default: null },

    /** Canal de YouTube de donde se importó (UC…). Un CanalTv programa los grabados de sus `fuentesYoutube`. */
    canalYoutube: { type: String, default: null, match: RX_CANAL_YOUTUBE },

    /**
     * Video suelto que una organización trajo para su canal de la TV (el id del canal). Sólo sale en la
     * TV si ese canal está visible. Al vincularlo a un partido pasa a ser un video común.
     */
    canalOrg: { type: Schema.Types.ObjectId, ref: 'CanalTv', default: null },

    /** false = queda en el catálogo pero no se programa en Overtime TV. */
    enTv: { type: Boolean, default: true },
    creadoPor: { type: String, ref: 'Usuario', default: null },
  },
  { timestamps: true },
);

VideoSchema.index({ partido: 1, orden: 1 });
VideoSchema.index({ competencia: 1, createdAt: -1 });
VideoSchema.index({ canalYoutube: 1 });
VideoSchema.index({ canalOrg: 1 });
// Una misma cámara no se repite en un partido. Los videos sueltos no tienen esta restricción.
VideoSchema.index(
  { partido: 1, youtubeId: 1 },
  { unique: true, partialFilterExpression: { partido: { $type: 'objectId' } } },
);

export default mongoose.models.Video || mongoose.model('Video', VideoSchema);
