import mongoose from 'mongoose';
const { Schema, model } = mongoose;

/**
 * Convocatoria - a quién cita un equipo para un partido y qué contestó cada uno.
 *
 * Separada de JugadorPartido a propósito: aquello es la alineación oficial, es pública y en una
 * competencia la carga la organización. Esto es del equipo y el rival no puede verlo.
 *
 * Se escribe siempre con `modificarConvocatoria` (services/convocatoriaService.js): el DT cambia la
 * lista mientras los jugadores contestan, y el control de versión evita que uno pise al otro.
 */
const convocadoSchema = new Schema(
  {
    jugador: { type: Schema.Types.ObjectId, ref: 'Jugador', required: true },
    /** 'espera' lo ve sólo el staff; el orden de la lista es el orden en que entrarían. */
    lugar: { type: String, enum: ['convocado', 'espera'], required: true },
    respuesta: { type: String, enum: ['sin_respuesta', 'voy', 'no_voy'], default: 'sin_respuesta' },
    /** Sólo para el staff. */
    motivo: { type: String, trim: true, default: '', maxlength: 200 },
    respondidoEn: { type: Date, default: null },
    /** La cargó el staff por el jugador. */
    porStaff: { type: Boolean, default: false },
    /** Lo que había dicho antes de que el partido cambiara de día. */
    respuestaPrevia: { type: String, enum: ['voy', 'no_voy', null], default: null },
  },
  { _id: false }
);

const convocatoriaSchema = new Schema(
  {
    equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', required: true },
    partido: { type: Schema.Types.ObjectId, ref: 'Partido', required: true },
    estado: { type: String, enum: ['borrador', 'enviada', 'cerrada'], default: 'borrador' },
    jugadores: { type: [convocadoSchema], default: [] },
    /** Las leen todos los convocados. */
    indicaciones: { type: String, trim: true, default: '', maxlength: 1000 },
    /** Los convocados ven el resumen del rival. */
    compartirRival: { type: Boolean, default: false },
    enviadaEn: { type: Date, default: null },
    /** Fecha y lugar que conocen los convocados: comparándolos con el partido se sabe si cambió. */
    fechaPartido: { type: Date, default: null },
    lugarPartido: { type: String, default: '' },
    creadoPor: { type: String, ref: 'Usuario', required: true },
  },
  { timestamps: true, optimisticConcurrency: true }
);

convocatoriaSchema.index({ equipo: 1, partido: 1 }, { unique: true });
convocatoriaSchema.index({ partido: 1 });
convocatoriaSchema.index({ 'jugadores.jugador': 1 });

export default model('Convocatoria', convocatoriaSchema);
