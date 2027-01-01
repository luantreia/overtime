import { marcadorDeSets } from '../../utils/marcadorDeSets.js';
import mongoose from 'mongoose';
import '../Equipo/Equipo.js';
import { videoPartidoSchema, relojEnVivoSchema, ventanaPartidoSchema } from './tiempoVideo.js';
const Schema = mongoose.Schema;

// A dónde avanza el ganador o el perdedor de un partido de llave.
const enlaceBracketSchema = new Schema({
  llave: { type: String, enum: ['ganadores', 'perdedores', 'gran_final'], required: true },
  ronda: { type: Number, required: true },
  posicion: { type: Number, required: true },
  slot: { type: String, enum: ['local', 'visitante'], required: true },
  // El partido destino. Manda sobre la posición, que la organización puede reordenar.
  partido: { type: Schema.Types.ObjectId, ref: 'Partido' },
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

  // Llave generada por el sistema (utils/generarEliminatoria.js y generarDobleEliminacion.js). En
  // eliminación simple todo es 'ganadores' y el tercer puesto es 'perdedores'. Null en los partidos
  // cargados a mano y en las llaves viejas: esos no avanzan solos.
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

  // Un equipo se bajó con el torneo empezado (services/bajaEnCursoService.js). 'perdido': se canceló y
  // la tabla le da la victoria al rival. 'anulado': no cuenta para la tabla, aunque se haya jugado.
  baja: {
    type: new Schema({
      equipo: { type: Schema.Types.ObjectId, ref: 'Equipo', required: true },
      efecto: { type: String, enum: ['perdido', 'anulado'], required: true },
      estadoAntes: { type: String, required: true },
    }, { _id: false }),
    default: null,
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
    useSuddenDeath: { type: Boolean },
    autoPauseGlobal: { type: Boolean },
    enableCountdown: { type: Boolean },
    enableWhistle: { type: Boolean },
    voiceVolume: { type: Number },
    buzzerVolume: { type: Number },
    voiceRate: { type: Number },
    voiceIndex: { type: Number },
    // Peso en el ranking global de un partido sin competencia (La Plaza: 0.3 a 0.7).
    multiplicador: { type: Number },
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

  const { local, visitante } = marcadorDeSets(sets, this.modalidad);
  this.marcadorLocal = local;
  this.marcadorVisitante = visitante;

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
    // Sin los dos equipos queda sin nombre: guardar "Local vs Visitante" tapaba a los reales
    // cuando se definían después.
    const nombreDe = async (pf, equipo) => {
      const conocido = pf?.participacionTemporada?.equipo?.nombre || equipo?.nombre;
      if (conocido || !equipo) return conocido;
      return (await mongoose.model('Equipo').findById(equipo).select('nombre').session(this.$session()).lean())?.nombre;
    };
    const [nombreLocal, nombreVisitante] = this.nombrePartido
      ? []
      : [await nombreDe(pfLocal, this.equipoLocal), await nombreDe(pfVisitante, this.equipoVisitante)];

    if (nombreLocal && nombreVisitante) {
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

// En una llave, el ganador pasa solo a la ronda siguiente. Se acumula en $locals porque el hook de
// abajo puede volver a guardar el partido (recalcularMarcador) antes de que se llegue a avanzar.
PartidoSchema.pre('save', function (next) {
  if (this.llave && ['estado', 'marcadorLocal', 'marcadorVisitante'].some((c) => this.isModified(c))) {
    this.$locals.tocaLlave = true;
  }
  next();
});

// La convocatoria de cada equipo sigue al partido: si cambia de día, vuelve a preguntar.
const CAMPOS_CONVOCATORIA = ['fecha', 'fechaConfirmada', 'estado', 'sede', 'cancha', 'ubicacion'];
const avisarConvocatorias = (id) =>
  import('../../services/convocatoriaService.js')
    .then((s) => s.sincronizarPartido(id))
    .catch((e) => console.error('No se pudo actualizar la convocatoria:', e.message));

PartidoSchema.pre('save', function (next) {
  this.$locals.tocaConvocatoria = !this.isNew && CAMPOS_CONVOCATORIA.some((c) => this.isModified(c));
  next();
});
PartidoSchema.post('save', function () {
  if (this.$locals.tocaConvocatoria) void avisarConvocatorias(this._id);
});

// El cuerpo arbitral sigue a la fecha, y al terminar cada equipo confirma o reclama el resultado.
const enSegundoPlano = (tarea, que) => void tarea().catch((e) => console.error(`No se pudo ${que}:`, e.message));
PartidoSchema.pre('save', function (next) {
  this.$locals.cambiaFecha = !this.isNew && this.isModified('fecha');
  this.$locals.seSuspende = !this.isNew && this.isModified('estado') && ['suspendido', 'cancelado'].includes(this.estado);
  this.$locals.tocaResultado = ['estado', 'marcadorLocal', 'marcadorVisitante', 'equipoLocal', 'equipoVisitante'].some((c) => this.isModified(c));
  next();
});
PartidoSchema.post('save', function () {
  const id = this._id;
  const avisar = !this.$locals.avisoArbitralAparte;
  if (this.$locals.cambiaFecha) {
    enSegundoPlano(async () => (await import('../../services/cuerpoArbitralService.js')).sincronizarAsignaciones(id, { avisar }), 'actualizar el cuerpo arbitral');
  }
  if (this.$locals.seSuspende) {
    enSegundoPlano(async () => (await import('../../services/cuerpoArbitralService.js')).avisarSuspension(id), 'avisar la suspensión');
  }
  if (this.$locals.tocaResultado && this.estado === 'finalizado') {
    enSegundoPlano(async () => (await import('../../services/confirmacionResultadoService.js')).abrirConfirmacion(id), 'pedir la confirmación del resultado');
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

  // 4. Ranking: aplicar el partido finalizado, y rehacerlo si una corrección cambió el ganador.
  try {
    if (this.isRanked && this.estado === 'finalizado') {
      if (this.rankedMeta?.applied) {
        // Los partidos sueltos anteriores a `multiplicador` quedaron con marcador 0-0 (no tienen
        // sets) aunque se aplicaron con el resultado del lobby: su marcador no sirve para corregir.
        if (!this.competencia && this.rankedMeta.multiplicador == null) return;
        const { resultadoAplicado, resultadoDePartido, revertRankedResult } = await import('../../services/ratingService.js');
        const previo = await resultadoAplicado(this._id);
        if (!previo || previo === resultadoDePartido(this)) return;
        await revertRankedResult(this._id.toString());
      }

      const { aplicarRankedDePartido, MULTIPLICADOR_SIN_COMPETENCIA } = await import('../../services/rankedPartidoService.js');
      const snapshot = await aplicarRankedDePartido(this);
      // Sin planteles no hay nada aplicado: queda pendiente para cuando se carguen.
      if (!snapshot.players.length) return;
      if (!this.competencia && this.rankedMeta.multiplicador == null) {
        this.rankedMeta.multiplicador = MULTIPLICADOR_SIN_COMPETENCIA;
      }
      const ratingDeltas = snapshot.players.map(({ player, delta }) => ({ player, delta }));
      this.rankedMeta.snapshot = snapshot;
      this.rankedMeta.applied = true;
      this.rankedMeta.appliedAt = new Date();

      // updateOne y no save: no tiene que volver a disparar este hook.
      await mongoose.model('Partido').updateOne(
        { _id: this._id },
        {
          $set: {
            'rankedMeta.applied': true,
            'rankedMeta.appliedAt': this.rankedMeta.appliedAt,
            'rankedMeta.snapshot': snapshot,
            'rankedMeta.multiplicador': this.rankedMeta.multiplicador,
            ratingDeltas,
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


// Ponerle día a un partido lo confirma. Si empieza sin día puesto, es ahora.
PartidoSchema.pre('save', function (next) {
  if (!this.isNew && this.fechaConfirmada === false && !this.isModified('fechaConfirmada')) {
    if (this.isModified('estado') && this.estado === 'en_juego' && !this.isModified('fecha')) this.fecha = new Date();
    if (this.isModified('fecha') && this.fecha) this.fechaConfirmada = true;
  }
  next();
});

PartidoSchema.pre('save', function (next) {
  this.$locals.empezo = this.isModified('estado') && ['en_juego', 'finalizado'].includes(this.estado);
  next();
});
PartidoSchema.post('save', async function () {
  if (!this.$locals.empezo || !this.temporada) return;
  try {
    const { empezarTemporada } = await import('../../services/campeonService.js');
    await empezarTemporada(this.temporada);
  } catch (err) {
    console.error('[temporada] no se pudo marcar en curso', String(this.temporada), err.message);
  }
});

PartidoSchema.post('save', async function () {
  if (!this.$locals.tocaLlave || this.estado !== 'finalizado') return;
  this.$locals.tocaLlave = false;
  try {
    const { avanzarLlave } = await import('../../services/avanceLlaveService.js');
    this.$locals.avisoLlave = await avanzarLlave(this._id);
  } catch (err) {
    // El resultado ya está guardado: un problema al avanzar no puede hacerlo fallar.
    console.error('[llave] no se pudo avanzar', String(this._id), err.message);
    this.$locals.avisoLlave = 'El resultado se guardó, pero no pudimos pasar al ganador a la ronda siguiente. Volvé a guardarlo.';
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
