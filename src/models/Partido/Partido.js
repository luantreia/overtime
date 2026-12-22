import mongoose from 'mongoose';
import { videoPartidoSchema, relojEnVivoSchema, ventanaPartidoSchema } from './tiempoVideo.js';
const Schema = mongoose.Schema;

// A dónde avanza el ganador o el perdedor de un partido de llave (doble eliminación).
const enlaceBracketSchema = new Schema({
  llave: { type: String, enum: ['ganadores', 'perdedores', 'gran_final'], required: true },
  ronda: { type: Number, required: true },
  posicion: { type: Number, required: true },
  slot: { type: String, enum: ['local', 'visitante'], required: true },
}, { _id: false });

const PartidoSchema = new Schema({
  competencia: { type: Schema.Types.ObjectId, ref: 'Competencia' },
  temporada: { type: Schema.Types.ObjectId, ref: 'Temporada' },
  fase: { type: Schema.Types.ObjectId, ref: 'Fase' },

  etapa: {
    type: String,
    enum: ['treintaidosavos', 'dieciseisavos', 'octavos', 'cuartos', 'semifinal', 'final', 'tercer_puesto', 'repechaje', 'otro'],
    default: null
  },

  grupo: { type: String, default: null },
  division: { type: String, default: null },
  jornada: { type: String, trim: true, default: null }, // ej. "5ª Fecha" — agrupa partidos de una fecha de liga sin importar cuántas competencias jueguen ese día

  // Llave de doble eliminación (ver utils/generarDobleEliminacion.js). Null en los demás formatos.
  llave: { type: String, enum: ['ganadores', 'perdedores', 'gran_final'], default: null },
  ronda: { type: Number, default: null },
  posicionBracket: { type: Number, default: null },
  condicional: { type: Boolean, default: false },
  avanzaGanadorA: { type: enlaceBracketSchema, default: null },
  avanzaPerdedorA: { type: enlaceBracketSchema, default: null },

  // Posición en la llave/bracket (0, 1, 2, 3...) para mantener orden de ramas
  posicionBracket: { type: Number, default: 0 },

  nombrePartido: { type: String, trim: true },

  // PROYECCIÓN del catálogo de videos (models/Video/Video.js): `videoUrl` es la cámara
  // principal y `videos` todas, en orden. Las apps los leen como siempre, pero NO se escriben
  // directo: pasar por services/videoCatalogoService.js, que los rearma desde el catálogo.
  videoUrl: { type: String, default: '' },
  videos: { type: [videoPartidoSchema], default: [] },

  // Dónde empieza y termina el partido en el tiempo del partido, en vivo o diferido (tiempoVideo.js).
  ventana: { type: ventanaPartidoSchema, default: null },

  // Reloj de las marcas en vivo: hora real → segundo de partido (ver tiempoVideo.js).
  relojEnVivo: { type: relojEnVivoSchema, default: null },

  modalidad: {
    type: String,
    enum: ['Foam', 'Cloth'],
    required: true,
    trim: true
  },
  categoria: {
    type: String,
    enum: ['Masculino', 'Femenino', 'Mixto', 'Libre'],
    required: true,
    trim: true
  },
  fecha: { type: Date, required: true },
  // false cuando la fecha es de relleno (fixture cargado sin día definido). `fecha` es
  // obligatoria, así que sin este campo un "a confirmar" se ve como un próximo real.
  fechaConfirmada: { type: Boolean, default: true },
  ubicacion: { type: String, trim: true },
  cancha: { type: String, trim: true, default: null },
  sede: { type: Schema.Types.ObjectId, ref: 'Sede', default: null },
  actividad: { type: Schema.Types.ObjectId, ref: 'Actividad', default: null },

  equipoLocal: { type: Schema.Types.ObjectId, ref: 'Equipo', required: false },
  equipoVisitante: { type: Schema.Types.ObjectId, ref: 'Equipo', required: false },
  participacionFaseLocal: { type: Schema.Types.ObjectId, ref: 'ParticipacionFase' },
  participacionFaseVisitante: { type: Schema.Types.ObjectId, ref: 'ParticipacionFase' },

  marcadorLocal: { type: Number, default: 0 },
  marcadorVisitante: { type: Number, default: 0 },

  marcadorModificadoManualmente: { type: Boolean, default: true }, // <-- nuevo campo

  // Duración de cada tiempo sólo para este partido (minutos). null = la de la fase o competencia.
  duracionTiempoMinutos: { type: Number, min: 1, max: 120, default: null },

  // Reloj de juego registrado: cada arranque, pausa, reanudación, ajuste y cambio de tiempo, con
  // la hora real del servidor (ver utils/relojJuego.js). Lo escribe TimerManager.
  relojJuego: {
    type: [new Schema({
      tipo: { type: String, enum: ['inicio', 'pausa', 'reanuda', 'ajuste', 'cambio_tiempo'], required: true },
      periodo: { type: Number, required: true },
      hora: { type: Date, required: true },
      /** Segundos que le quedaban al tiempo en ese momento. */
      restante: { type: Number, required: true },
      /** Sólo en 'ajuste': si el reloj seguía corriendo. */
      corriendo: { type: Boolean, default: undefined },
      /** Sólo en 'pausa'. */
      motivo: { type: String, enum: ['time_out', 'revision', 'otro', null], default: undefined },
      /** Time out: quién lo pidió. */
      lado: { type: String, enum: ['local', 'visitante', null], default: undefined },
    }, { _id: false })],
    default: [],
  },

  // Timer State Persistence
  timerMatchValue: { type: Number, default: 1200 }, // 20 mins in seconds
  timerMatchRunning: { type: Boolean, default: false },
  timerMatchLastUpdate: { type: Date, default: Date.now },
  period: { type: Number, default: 1 },

  // Modo de estadísticas: 'automatico' (calculado de sets) o 'manual' (ingresado directamente)
  modoEstadisticas: {
    type: String,
    enum: ['automatico', 'manual'],
    default: 'automatico'
  },

  // Modo de visualización: qué estadísticas mostrar al público ('automatico', 'manual', 'mixto')
  modoVisualizacion: {
    type: String,
    enum: ['automatico', 'manual', 'mixto'],
    default: 'automatico'
  },

  creadoPor: { type: String, ref: 'Usuario', required: true },
  administradores: [{ type: String, ref: 'Usuario' }],

  estado: {
    type: String,
    enum: ['programado', 'en_juego', 'finalizado', 'suspendido', 'cancelado'],
    default: 'programado'
  },

  // Ranked fields (optional)
  isRanked: { type: Boolean, default: false },
  rankedMeta: {
    applied: { type: Boolean, default: false },
    appliedAt: { type: Date },
    modalidad: { type: String },
    categoria: { type: String },
    teamColors: {
      local: { type: String, enum: ['rojo', 'azul'] },
      visitante: { type: String, enum: ['rojo', 'azul'] }
    },
    temporadaId: { type: Schema.Types.ObjectId, ref: 'Temporada' },
    afkPlayers: [{ type: Schema.Types.ObjectId, ref: 'Jugador' }],
    startTime: { type: Date },
    endTime: { type: Date },
    // Configuración de tiempos
    matchDuration: { type: Number, default: 1200 }, // segundos
    setDuration: { type: Number, default: 180 },    // segundos
    suddenDeathLimit: { type: Number, default: 180 }, // segundos
    snapshot: {
      players: [
        {
          player: { type: Schema.Types.ObjectId, ref: 'Jugador' },
          pre: Number,
          post: Number,
          delta: Number,
          teamColor: { type: String, enum: ['rojo', 'azul'] }
        }
      ],
      teamAverages: { rojo: Number, azul: Number }
    }
  },
  ratingDeltas: [
    {
      player: { type: Schema.Types.ObjectId, ref: 'Jugador' },
      delta: Number
    }
  ]
}, { timestamps: true });

// Virtuales para equipos reales
PartidoSchema.virtual('equipoLocalReal').get(function () {
  return this.participacionFaseLocal?.participacionTemporada?.equipo || this.equipoLocal;
});
PartidoSchema.virtual('equipoVisitanteReal').get(function () {
  return this.participacionFaseVisitante?.participacionTemporada?.equipo || this.equipoVisitante;
});

PartidoSchema.virtual('nombreResumido').get(function () {
  return `${this.nombrePartido || 'Partido'} (${this.fecha?.toLocaleDateString()})`;
});

// Virtual para sets
PartidoSchema.virtual('sets', {
  ref: 'SetPartido',
  localField: '_id',
  foreignField: 'partido'
});

// Virtual para equipos de ranked
PartidoSchema.virtual('matchTeams', {
  ref: 'MatchTeam',
  localField: '_id',
  foreignField: 'partidoId'
});

// Método para recalcular marcador a partir de sets
PartidoSchema.methods.recalcularMarcador = async function () {
  if (this.marcadorModificadoManualmente) {
    // Si fue modificado manualmente, no recalculamos automático
    return;
  }

  // Guarda de reentrada: post('save') vuelve a llamar a este método para
  // partidos finalizados, y este método termina en this.save(). Sin esta
  // guarda esas dos llamadas se disparan entre sí en un ciclo infinito.
  if (this.$locals.recalculandoMarcador) {
    return;
  }

  const SetPartido = mongoose.model('SetPartido');
  const sets = await SetPartido.find({ partido: this._id });

  let puntosLocal = 0;
  let puntosVisitante = 0;

  for (const set of sets) {
    if (set.estadoSet !== 'finalizado') continue;

    if (this.modalidad === 'Cloth') {
      if (set.ganadorSet === 'local') puntosLocal += 2;
      else if (set.ganadorSet === 'visitante') puntosVisitante += 2;
      else if (set.ganadorSet === 'empate') {
        puntosLocal += 1;
        puntosVisitante += 1;
      }
    } else if (this.modalidad === 'Foam') {
      if (set.ganadorSet === 'local') puntosLocal += 1;
      else if (set.ganadorSet === 'visitante') puntosVisitante += 1;
    }
  }

  this.marcadorLocal = puntosLocal;
  this.marcadorVisitante = puntosVisitante;

  this.$locals.recalculandoMarcador = true;
  try {
    await this.save();
  } finally {
    this.$locals.recalculandoMarcador = false;
  }
};

PartidoSchema.pre('save', async function (next) {
  try {
    const Fase = mongoose.model('Fase');
    const ParticipacionFase = mongoose.model('ParticipacionFase');
    const Competencia = mongoose.model('Competencia');

    // --- 0. Validar que 'cancha' pertenezca a la Sede seleccionada ---
    // Si la sede todavía no tiene canchas cargadas, no se bloquea (texto libre transicional).
    if (this.sede && this.cancha && (this.isModified('sede') || this.isModified('cancha'))) {
      const Sede = mongoose.model('Sede');
      const sedeDoc = await Sede.findById(this.sede).select('canchas');
      if (sedeDoc && sedeDoc.canchas.length > 0 && !sedeDoc.canchas.includes(this.cancha)) {
        return next(new Error(`La cancha "${this.cancha}" no pertenece a la sede seleccionada`));
      }
    }

    // --- 1. Completar competencia y temporada desde fase ---
    if ((!this.competencia || !this.temporada) && this.fase) {
      const fase = await Fase.findById(this.fase)
      .populate({
        path: 'temporada',
        populate: { path: 'competencia' }
      });
      if (fase?.temporada?.competencia?._id && !this.competencia) {
        this.competencia = fase.temporada.competencia._id;
      }
      if (fase?.temporada?._id && !this.temporada) {
        this.temporada = fase.temporada._id;
      }
    }

    // --- 2. Completar modalidad/categoría desde competencia ---
    if (this.competencia && (!this.modalidad || !this.categoria)) {
      const comp = await Competencia.findById(this.competencia);
      if (!this.modalidad && comp?.modalidad) this.modalidad = comp.modalidad;
      if (!this.categoria && comp?.categoria) this.categoria = comp.categoria;
    }

    // --- 3. Completar equipoLocal/equipoVisitante si vienen participaciones ---
    let pfLocal, pfVisitante;

    if (this.participacionFaseLocal && !this.equipoLocal) {
      pfLocal = await ParticipacionFase.findById(this.participacionFaseLocal).populate({
        // ParticipacionTemporada guarda el equipo directo (no hay equipoCompetencia en el schema).
        path: 'participacionTemporada',
        populate: { path: 'equipo', select: 'nombre' }
      });
      this.equipoLocal = pfLocal?.participacionTemporada?.equipo?._id;
    }

    if (this.participacionFaseVisitante && !this.equipoVisitante) {
      pfVisitante = await ParticipacionFase.findById(this.participacionFaseVisitante).populate({
        // ParticipacionTemporada guarda el equipo directo (no hay equipoCompetencia en el schema).
        path: 'participacionTemporada',
        populate: { path: 'equipo', select: 'nombre' }
      });
      this.equipoVisitante = pfVisitante?.participacionTemporada?.equipo?._id;
    }

    // --- 4. Completar grupo/división si coinciden ---
    if (pfLocal && pfVisitante) {
      if (pfLocal.grupo && pfVisitante.grupo && pfLocal.grupo === pfVisitante.grupo) {
        this.grupo = pfLocal.grupo;
      }
      if (pfLocal.division && pfVisitante.division && pfLocal.division === pfVisitante.division) {
        this.division = pfLocal.division;
      }
    }

    // --- 5. Generar nombre si no está ---
    const nombreLocal = pfLocal?.participacionTemporada?.equipo?.nombre || this.equipoLocal?.nombre || 'Local';
    const nombreVisitante = pfVisitante?.participacionTemporada?.equipo?.nombre || this.equipoVisitante?.nombre || 'Visitante';

    if (!this.nombrePartido) {
      if (this.competencia && this.competencia.nombre) {
        this.nombrePartido = `${this.competencia.nombre} - ${nombreLocal} vs ${nombreVisitante}`;
      } else {
        this.nombrePartido = `${nombreLocal} vs ${nombreVisitante} - ${this.categoria} - ${this.modalidad}`;
      }
    }

    next();
  } catch (err) {
    next(err);
  }
});

PartidoSchema.post('save', async function () {
  if (this.estado !== 'finalizado') return;

  // 1. Recalcular marcador si es necesario
  await this.recalcularMarcador();

  // 2. Actualizar tabla de posiciones. Solo tiene sentido si el partido pertenece a una fase
  //    (los amistosos no tienen tabla de posiciones que recalcular).
  if (this.fase) {
    const { actualizarParticipacionFase } = await import('../../services/participacionFaseService.js');
    const faseId = this.fase.toString();

    // En playoffs, las rondas posteriores a la primera se generan sin participacionFaseLocal/
    // Visitante (todavía no se sabe qué participación juega ahí hasta que se resuelve la ronda
    // anterior — no hay un paso automático que "avance" al ganador) y muchas veces terminan
    // cargadas a mano con los equipos directamente. Sin este fallback por equipoId, esos
    // partidos quedan finalizado pero nunca disparan el recálculo: la ParticipacionFase del
    // equipo en esa fase se queda en 0 para siempre aunque el partido tenga resultado real.
    const localRef = this.participacionFaseLocal
      ? this.participacionFaseLocal.toString()
      : this.equipoLocal?.toString();
    const visitanteRef = this.participacionFaseVisitante
      ? this.participacionFaseVisitante.toString()
      : this.equipoVisitante?.toString();

    if (localRef) {
      await actualizarParticipacionFase(localRef, faseId);
    }
    if (visitanteRef) {
      await actualizarParticipacionFase(visitanteRef, faseId);
    }
  }

  // 3. Actualizar EquipoPartido
  const EquipoPartido = mongoose.model('EquipoPartido');
  const equipos = await EquipoPartido.find({ partido: this._id });

  for (const ep of equipos) {
    if (this.marcadorLocal === this.marcadorVisitante) {
      ep.resultado = 'empate';
    } else if (
      (ep.esLocal && this.marcadorLocal > this.marcadorVisitante) ||
      (!ep.esLocal && this.marcadorVisitante > this.marcadorLocal)
    ) {
      ep.resultado = 'ganado';
    } else {
      ep.resultado = 'perdido';
    }
    await ep.save();
  }

  // 4. Apply ranked rating updates once per finalized match
  try {
    if (this.isRanked && this.estado === 'finalizado' && !(this.rankedMeta?.applied)) {
      const normalizeEnum = (val) => {
        if (!val) return val;
        const s = val.toLowerCase().trim();
        if (s === 'foam') return 'Foam';
        if (s === 'cloth') return 'Cloth';
        if (s === 'masculino') return 'Masculino';
        if (s === 'femenino') return 'Femenino';
        if (s === 'mixto') return 'Mixto';
        if (s === 'libre') return 'Libre';
        return val;
      };

      const modalidad = normalizeEnum(this.rankedMeta?.modalidad || this.modalidad);
      const categoria = normalizeEnum(this.rankedMeta?.categoria || this.categoria);

      // Determine winner mapped to team colors
      let winner = 'empate';
      const localColor = this.rankedMeta?.teamColors?.local || 'rojo';
      const visitanteColor = this.rankedMeta?.teamColors?.visitante || 'azul';
      if (this.marcadorLocal > this.marcadorVisitante) winner = localColor;
      else if (this.marcadorVisitante > this.marcadorLocal) winner = visitanteColor;

      // Try to resolve competenciaId and temporadaId from all possible fields
      let competenciaId = this.competencia?._id || this.competencia || this.rankedMeta?.competenciaId;
      let temporadaId = this.temporada?._id || this.temporada || this.rankedMeta?.temporadaId;

      // If we have a phase, we can derive season and possibly competition
      if ((!temporadaId || !competenciaId) && this.fase) {
        const Fase = mongoose.model('Fase');
        const phaseId = this.fase?._id || this.fase;
        const faseDoc = await Fase.findById(phaseId).populate({
          path: 'temporada',
          populate: { path: 'competencia' }
        });
        if (faseDoc?.temporada) {
          if (!temporadaId) temporadaId = faseDoc.temporada._id;
          if (!competenciaId) competenciaId = faseDoc.temporada.competencia?._id || faseDoc.temporada.competencia;
        }
      }

      // If we still miss competition but have season, try to get it from Season model
      if (!competenciaId && temporadaId) {
        const Temporada = mongoose.model('Temporada');
        const tempDoc = await Temporada.findById(temporadaId);
        if (tempDoc?.competencia) {
           competenciaId = tempDoc.competencia;
        }
      }

      const { applyRankedResult } = await import('../../services/ratingService.js');
      const afkPlayerIds = (this.rankedMeta?.afkPlayers || []).map(id => id.toString());

      let finalSnapshot = null;

      // Global Expansion Plan Logic:
      // Level 1 (Master) Multiplier:
      // - Verified Org: 1.0x
      // - Unverified Org: 0x (Skipped)
      // - No Org (Plaza): 0.3x
      let globalMultiplier = 0.3;
      let shouldApplyGlobal = true;

      if (competenciaId) {
        const Competencia = mongoose.model('Competencia');
        const compDoc = await Competencia.findById(competenciaId).populate('organizacion').lean();

        if (compDoc?.organizacion && compDoc.organizacion.verificada) {
          globalMultiplier = 1.0;
        } else {
          shouldApplyGlobal = false;
        }
      }

      // All 3 scopes write to independent (competenciaId, temporadaId) combos — safe to run in parallel
      const scopeTasks = [];

      // 1. Apply to Global MASTER (Absolute App Global)
      if (shouldApplyGlobal) {
        scopeTasks.push(applyRankedResult({
          partidoId: this._id,
          competenciaId: null,
          temporadaId: null,
          modalidad,
          categoria,
          result: winner,
          afkPlayerIds,
          multiplier: globalMultiplier
        }));
      }

      // 2. Apply to COMPETITION GLOBAL (Level 2)
      if (competenciaId) {
        scopeTasks.push(applyRankedResult({
          partidoId: this._id,
          competenciaId,
          temporadaId: null,
          modalidad,
          categoria,
          result: winner,
          afkPlayerIds,
          multiplier: 1.0
        }));
      }

      // 3. Apply to SEASON (Level 3)
      if (temporadaId && competenciaId) {
        scopeTasks.push(applyRankedResult({
          partidoId: this._id,
          competenciaId,
          temporadaId,
          modalidad,
          categoria,
          result: winner,
          afkPlayerIds,
          multiplier: 1.0
        }));
      }

      const scopeResults = await Promise.all(scopeTasks);
      finalSnapshot = scopeResults[scopeResults.length - 1] || null;

      this.rankedMeta = this.rankedMeta || {};
      this.rankedMeta.snapshot = finalSnapshot;
      this.rankedMeta.applied = true;
      this.rankedMeta.appliedAt = new Date();
      const ratingDeltas = (finalSnapshot?.players || []).map(p => ({ 
        player: p.playerId, 
        delta: Math.round(p.delta * 10) / 10 
      }));
      
      // Update without re-triggering this hook to avoid recursion
      await mongoose.model('Partido').updateOne(
        { _id: this._id },
        { 
          $set: { 
            'rankedMeta.applied': true,
            'rankedMeta.appliedAt': this.rankedMeta.appliedAt,
            'rankedMeta.snapshot': finalSnapshot,
            'ratingDeltas': ratingDeltas
          } 
        }
      );
    } else if (this.isRanked && this.estado !== 'finalizado' && this.rankedMeta?.applied) {
      // Des-finalizado (corrección): sacar los deltas aplicados para que el próximo finalize
      // aplique de cero (auditoría 2026-12-20, #12). El updateOne condicional reclama la
      // reversión: si dos saves llegan juntos, sólo uno revierte.
      const reclamo = await mongoose.model('Partido').updateOne(
        { _id: this._id, 'rankedMeta.applied': true },
        { $set: { 'rankedMeta.applied': false, 'rankedMeta.snapshot': null, ratingDeltas: [] } }
      );
      if (reclamo.modifiedCount === 1) {
        const { revertRankedResult } = await import('../../services/ratingService.js');
        await revertRankedResult(this._id.toString());
      }
      this.rankedMeta.applied = false;
    }
  } catch (err) {
    console.error('[Partido.postSave ranked] error', err);
  }
});


/**
 * Hasta acá la colección no tenía ningún índice más allá de `_id`: toda consulta por equipo,
 * por competencia o por fecha escaneaba la colección entera. No se notaba con pocos partidos,
 * pero la línea temporal del panel de DT filtra justamente por eso —"todos los de foam contra
 * Marvin en 2026"— y hace un rango de fechas sobre los partidos de un equipo.
 *
 * Un equipo aparece como local O como visitante, y Mongo no puede usar un índice para las dos
 * ramas de un `$or` con un solo índice compuesto, así que van dos: cada rama usa el suyo, con
 * `fecha` de segunda clave para que el ordenamiento y el rango salgan del mismo índice.
 */
PartidoSchema.index({ equipoLocal: 1, fecha: -1 });
PartidoSchema.index({ equipoVisitante: 1, fecha: -1 });
PartidoSchema.index({ competencia: 1, fecha: -1 });
PartidoSchema.index({ fecha: -1 });
// Historial de rating por jugador (GET /api/ranked/jugadores/:id/historial). Multikey: una entrada por
// cada delta del partido (~ jugadores del partido). Costo: indice extra que se actualiza al guardar ratingDeltas.
PartidoSchema.index({ 'ratingDeltas.player': 1 });

PartidoSchema.set('toJSON', { virtuals: true });
PartidoSchema.set('toObject', { virtuals: true });

export default mongoose.model('Partido', PartidoSchema);
