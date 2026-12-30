import mongoose from 'mongoose';
import { edicionPara } from '../../services/edicionService.js';
import './Competencia.js';

const TemporadaSchema = new mongoose.Schema({
  competencia: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Competencia',
    required: true,
  },
  // La edición del certamen ("Nacional 2027"). La pone el hook de abajo.
  edicion: { type: mongoose.Schema.Types.ObjectId, ref: 'Edicion', default: null, index: true },
  nombre: {
    type: String,
    required: true,
    trim: true,
  },
  descripcion: String,

  fechaInicio: Date,
  fechaFin: Date,

  estado: {
    type: String,
    enum: ['en_creacion', 'en_curso', 'finalizada'],
    default: 'en_creacion',
  },
  ganador: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Equipo',
    default: null,
  },

  creadoPor: {
    type: String,
    ref: 'Usuario',
    required: true,
  },
  administradores: [{
    type: String,
    ref: 'Usuario',
  }]
}, { timestamps: true });

TemporadaSchema.pre('save', async function ubicarEnSuEdicion() {
  if (!this.isNew && !this.isModified('nombre') && !this.isModified('competencia')) return;
  const session = this.$session();
  const competencia = await mongoose.model('Competencia').findById(this.competencia).select('certamen').session(session).lean();
  this.edicion = await edicionPara({ temporada: this, certamenId: competencia?.certamen, session });
});

export default mongoose.model('Temporada', TemporadaSchema);
