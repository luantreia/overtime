import mongoose from 'mongoose';
const { Schema, model } = mongoose;

/**
 * Notificacion - un aviso para una persona concreta, dentro de la app (campana y tiempo real).
 *
 * `usuario` es el uid de la cuenta destinataria (no la ficha de jugador). Las fichas sin dueño
 * no reciben avisos porque no tienen cuenta a la que llegar.
 *
 * `app` indica en qué frontend abre el `link`: 'manager' (panel del jugador), 'dt'
 * (dodgeballmanager) u 'organizaciones'. El link es una ruta relativa de esa app.
 */
export const TIPOS_NOTIFICACION = [
  'entrenamiento-convocado',
  'entrenamiento-cambiado',
  'entrenamiento-respuesta',
  'entrenamiento-recordatorio',
  'convocatoria-convocado',
  'convocatoria-cambiada',
  'convocatoria-respuesta',
  'convocatoria-recordatorio',
  'solicitud-pendiente',
  'solicitud-resuelta',
  'arbitraje-asignado',
  'arbitraje-cambiado',
  'arbitraje-equipo',
  'arbitro-postulado',
  'arbitro-resuelto',
  'jornada-programada',
  'resultado-confirmar',
  'resultado-resuelto',
  'afiliacion-pedida',
  'afiliacion-resuelta',
  'afiliacion-cortada',
  'equipo-no-participa',
  'reglas-cambiadas',
  'anfitriona-pedida',
  'anfitriona-resuelta',
  'anfitriona-terminada',
  'organizacion-oculta',
];

export const APPS_NOTIFICACION = ['manager', 'dt', 'organizaciones'];

const notificacionSchema = new Schema(
  {
    usuario: { type: String, required: true },
    tipo: { type: String, enum: TIPOS_NOTIFICACION, required: true },
    titulo: { type: String, required: true, trim: true, maxlength: 160 },
    mensaje: { type: String, default: '', trim: true, maxlength: 500 },
    link: { type: String, default: '' },
    app: { type: String, enum: APPS_NOTIFICACION, default: 'manager' },
    entidad: { type: String, default: null },
    entidadId: { type: String, default: null },
    leida: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

// Bandeja del usuario: lista paginada y contador de no leídas.
notificacionSchema.index({ usuario: 1, leida: 1, createdAt: -1 });

// Las notificaciones viejas se borran solas a los 90 días.
notificacionSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });

export default model('Notificacion', notificacionSchema);
