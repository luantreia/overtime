import mongoose from 'mongoose';
const { Schema, model } = mongoose;

/**
 * Afiliacion - un equipo o una organización pertenece a otra organización (equipo → club →
 * asociación → federación). La pide cualquiera de los dos lados y vale cuando el otro la acepta.
 * Muestra y da confianza: no da permisos sobre lo del otro, salvo `gestion`, que se prende aparte.
 */
export const ESTADOS_AFILIACION = ['pendiente', 'activa', 'rechazada', 'cancelada', 'vencida', 'cortada'];
export const LADOS_AFILIACION = ['afiliado', 'organizacion'];
/** Quién le dio el equipo: su propio admin, o Overtime porque no tenía ninguno. */
export const ORIGENES_GESTION = ['equipo', 'overtime'];

/** Lo que un lado eligió que no se muestre por esta afiliación. Alcanza con que oculte uno. */
const ocultaDe = () => ({
  actividades: { type: Boolean, default: false },
  sedes: { type: Boolean, default: false },
});

const afiliacionSchema = new Schema({
  // La que recibe afiliados.
  organizacion: { type: Schema.Types.ObjectId, ref: 'Organizacion', required: true },
  // Quién se afilia: exactamente uno de los dos.
  equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', default: null },
  afiliada: { type: Schema.Types.ObjectId, ref: 'Organizacion', default: null },

  estado: { type: String, enum: ESTADOS_AFILIACION, default: 'pendiente' },

  iniciadaPor: { type: String, enum: LADOS_AFILIACION, required: true },
  pedidaPor: { type: String, ref: 'Usuario', required: true },
  vence: { type: Date, required: true },

  respondidaPor: { type: String, ref: 'Usuario', default: null },
  respondidaEn: { type: Date, default: null },

  cortadaPor: { type: String, ref: 'Usuario', default: null },
  cortadaPorLado: { type: String, enum: [...LADOS_AFILIACION, null], default: null },
  cortadaEn: { type: Date, default: null },

  oculta: { afiliado: ocultaDe(), organizacion: ocultaDe() },

  // La organización administra el equipo (datos, plantel y entrenamientos). Reglas en
  // services/gestionEquiposService.js. Sólo vale con la afiliación activa.
  gestion: {
    activa: { type: Boolean, default: false },
    origen: { type: String, enum: [...ORIGENES_GESTION, null], default: null },
    por: { type: String, ref: 'Usuario', default: null },
    desde: { type: Date, default: null },
    hasta: { type: Date, default: null },
  },

  // `clave` identifica al par y `vigente` acompaña a pendiente/activa: juntas garantizan que haya
  // una sola a la vez, aunque los dos lados la pidan en el mismo momento.
  clave: { type: String, required: true },
  vigente: { type: Boolean, default: true },
}, { timestamps: true });

afiliacionSchema.pre('validate', function (next) {
  if (!!this.equipo === !!this.afiliada) return next(new Error('Una afiliación es de un equipo o de una organización'));
  this.clave = `${this.organizacion}:${this.equipo ?? this.afiliada}`;
  this.vigente = ['pendiente', 'activa'].includes(this.estado);
  return next();
});

afiliacionSchema.index({ clave: 1 }, { unique: true, partialFilterExpression: { vigente: true } });
afiliacionSchema.index({ organizacion: 1, estado: 1 });
afiliacionSchema.index({ equipo: 1, estado: 1 });
afiliacionSchema.index({ afiliada: 1, estado: 1 });
// A un equipo lo administra una sola organización a la vez.
afiliacionSchema.index(
  { equipo: 1 },
  { name: 'una_gestion_por_equipo', unique: true, partialFilterExpression: { estado: 'activa', 'gestion.activa': true } },
);

export default model('Afiliacion', afiliacionSchema);
