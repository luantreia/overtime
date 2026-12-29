import mongoose from 'mongoose';
const { Schema, model } = mongoose;

/**
 * EtiquetasJugador - de qué juega y en qué se destaca, según el staff de UN equipo.
 *
 * No va en Jugador ni en el contrato: la ficha es pública, y quien se va y vuelve tiene dos contratos.
 */
const etiquetasJugadorSchema = new Schema(
  {
    equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', required: true },
    jugador: { type: Schema.Types.ObjectId, ref: 'Jugador', required: true },
    etiquetas: [{
      type: String,
      enum: ['corner', 'center', 'tirador', 'catcher', 'bloqueador', 'simultaneo', 'contraataque', 'lider'],
    }],
  },
  { timestamps: true }
);

etiquetasJugadorSchema.index({ equipo: 1, jugador: 1 }, { unique: true });

export default model('EtiquetasJugador', etiquetasJugadorSchema);
