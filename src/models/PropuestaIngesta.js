// Borrador del esquema de PropuestaIngesta (staging de la ingesta).
// Todavía NO está conectado a overtime/: cuando se integre, va a
// overtime/src/models/PropuestaIngesta.js y hay que correr `npm run tipos`.
//
// Regla central: un conector nunca escribe en las colecciones de dominio.
// Solo crea PropuestaIngesta. Al aprobarla, el backend crea el registro
// de dominio y registra el id en `destinoId`.
import mongoose from 'mongoose';
const { Schema, model } = mongoose;

const TIPOS_ENTIDAD = ['organizacion', 'competencia', 'temporada', 'fase', 'equipo', 'jugador', 'jugadorEquipo', 'partido'];

// Subdocumentos sin _id propio: son valores, no entidades.
const CandidatoSchema = new Schema({
    entidad: { type: Schema.Types.ObjectId, required: true },
    score: { type: Number, min: 0, max: 1, required: true },
}, { _id: false });

const FuenteSchema = new Schema({
    conector: { type: String, required: true },        // p. ej. "copafacil-planilla", "wdbf-catalogo"
    tipo: { type: String, enum: ['csv', 'xlsx', 'api', 'web', 'pdf', 'manual'], required: true },
    uri: { type: String },                             // URL o nombre de archivo
    ubicacion: { type: String },                       // hoja/fila/selector, si aplica
    capturadoEn: { type: Date, required: true },
}, { _id: false });

const PropuestaIngestaSchema = new Schema({
    // Qué entidad de dominio propone crear o actualizar.
    tipo: { type: String, enum: TIPOS_ENTIDAD, required: true, index: true },

    // Agrupación para revisión por bloques ("Liga Metropolitana 2026 · Apertura").
    lote: { type: String, required: true, index: true },   // id de la corrida del conector
    bloque: { type: String, required: true },              // p. ej. "competencia:metropolitana-2026"

    // Payload normalizado, con la forma que espera el dominio. Se valida al aprobar, no al proponer.
    datosPropuestos: { type: Schema.Types.Mixed, required: true },

    // Si el matching encontró una entidad existente, su id. Null = creación nueva.
    entidadExistente: { type: Schema.Types.ObjectId, default: null },
    // Candidatos cuando el matching duda (empate o score medio). Lo decide un humano.
    candidatos: { type: [CandidatoSchema], default: [] },

    // Procedencia: de dónde salió el dato, para auditar y revertir por fuente.
    fuente: { type: FuenteSchema, required: true },

    // Confianza del conector + motivos (sirve para auto-aprobar solo lo muy seguro, con reglas explícitas).
    confianza: { type: Number, min: 0, max: 1, required: true },
    motivosConfianza: [{ type: String }],

    // Clave natural para no proponer dos veces lo mismo al re-correr un conector.
    // Ej: hash de tipo + nombre normalizado + competencia + fuente.
    claveIdempotencia: { type: String, required: true, unique: true },

    estado: {
        type: String,
        enum: ['propuesta', 'aprobada', 'rechazada', 'cargada', 'error'],
        default: 'propuesta',
        index: true,
    },

    // Revisión humana.
    revisadoPor: { type: String, ref: 'Usuario' },
    revisadoEn: { type: Date },
    motivoRechazo: { type: String },

    // Aplicación a producción.
    destinoId: { type: Schema.Types.ObjectId, default: null },   // id del registro creado/actualizado
    solicitudEdicionId: { type: Schema.Types.ObjectId, ref: 'SolicitudEdicion', default: null }, // si pasó por el flujo estándar
    cargadaEn: { type: Date },
    error: { type: String },

    creadoPor: { type: String, default: 'sistema' },
}, { timestamps: true });

// Invariantes que el esquema no puede expresar solo con enums:
PropuestaIngestaSchema.pre('validate', function (next) {
    if (this.estado === 'cargada' && !this.destinoId) {
        return next(new Error('Una propuesta cargada necesita destinoId.'));
    }
    if (this.estado === 'rechazada' && !this.motivoRechazo) {
        return next(new Error('Una propuesta rechazada necesita motivoRechazo.'));
    }
    next();
});

// Consultas típicas: revisar un bloque pendiente y ver qué lote está en curso.
PropuestaIngestaSchema.index({ lote: 1, estado: 1 });
PropuestaIngestaSchema.index({ bloque: 1, estado: 1 });

export { TIPOS_ENTIDAD };
export default model('PropuestaIngesta', PropuestaIngestaSchema);
