import mongoose from 'mongoose';
import { tiposSolicitudMeta } from '../config/solicitudesMeta.js';
const { Schema, model } = mongoose;

const SolicitudEdicionSchema = new Schema({
    tipo: {
        type: String,
        enum: Object.keys(tiposSolicitudMeta),
        required: true,
        index: true,
    },

    entidad: { type: Schema.Types.ObjectId, required: false }, // puede no existir aún (nuevo contrato)

    datosPropuestos: {
        type: Schema.Types.Mixed, // Objeto con datos a validar
        required: true,
    },

    estado: {
        type: String,
        enum: ['pendiente', 'aceptado', 'rechazado', 'cancelado'],
        default: 'pendiente',
        index: true,
    },
    aceptadoPor: [
        {
            type: String,
            ref: 'Usuario',
        }
    ],

    requiereDobleConfirmacion: {
    type: Boolean,
    default: false,
    },

    motivoRechazo: { type: String },
    fechaAceptacion: { type: Date },
    fechaRechazo: { type: Date },

    creadoPor: { type: String, ref: 'Usuario', required: true },
    aprobadoPor: { type: String, ref: 'Usuario' },

    // Aprobación parcial: quien aprueba eligió incorporar sólo una parte de lo propuesto
    // (utils/seleccionAprobacion.js). Lo no elegido se descarta y la solicitud se cierra.
    // { incorporado: {...}, descartado: {...} }; null si se aprobó todo.
    aprobacionParcial: { type: Schema.Types.Mixed, default: null },

    // Reclamos de fichas de jugador (utils/reclamosJugador.js): cuándo y por qué pasó a los admins de
    // Overtime, y qué contestó el dueño si no estuvo de acuerdo.
    escaladaEn: { type: Date, default: null },
    escaladaPor: { type: String, enum: ['sin_respuesta', 'desacuerdo', null], default: null },
    respuestaDuenio: { type: String, default: null },

}, { timestamps: true });

export default model('SolicitudEdicion', SolicitudEdicionSchema);
