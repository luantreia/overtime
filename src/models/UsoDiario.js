import mongoose from 'mongoose';
import { APPS } from '../config/origenesPermitidos.js';

/**
 * Qué días usó cada cuenta cada app: un documento por usuario, app y día. No guarda qué hizo, ni IP
 * ni dispositivo. Lo escribe services/usoService.js.
 */
const usoDiarioSchema = new mongoose.Schema({
  usuario: { type: String, ref: 'Usuario', required: true },
  app: { type: String, enum: APPS, required: true },
  dia: { type: String, required: true }, // 'YYYY-MM-DD' en hora argentina
  ultimoAcceso: { type: Date, required: true },
});

usoDiarioSchema.index({ usuario: 1, app: 1, dia: 1 }, { unique: true });
usoDiarioSchema.index({ dia: 1 });

export default mongoose.model('UsoDiario', usoDiarioSchema);
