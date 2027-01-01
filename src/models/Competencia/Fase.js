import mongoose from 'mongoose';
import { puestoArbitralSchema } from '../Partido/DesignacionArbitral.js';
import { CUERPO_ARBITRAL } from '../../constants/matchPermissions.js';
import { MAX_MOVIMIENTOS, OPCIONES } from '../../utils/movimientosDivision.js';

/** Entre todos los equipos designados no pueden pedir más gente que lugares hay en cada puesto. */
const entranEnElCuerpo = (equipos = []) => equipos.length <= 4 && equipos.every((e) => e.puestos.length)
  && Object.entries(CUERPO_ARBITRAL).every(([rol, maximo]) => equipos.flatMap((e) => e.puestos)
    .filter((p) => p.rol === rol).reduce((n, p) => n + p.cantidad, 0) <= maximo);

const cuantos = { type: Number, min: 0, max: MAX_MOVIMIENTOS, default: 1 };
const elegida = (opciones) => ({ type: String, enum: opciones, default: opciones[0] });
/** Ascensos, descensos, bajas y equipos nuevos. Qué significa cada una: .claude/MOTOR_DE_TORNEOS.md */
const movimientosSchema = new mongoose.Schema({
  descienden: cuantos,
  ascienden: cuantos,
  promocion: cuantos,
  promocionEmpatada: elegida(OPCIONES.promocionEmpatada),
  cubreBaja: elegida(OPCIONES.cubreBaja),
  bajaEnCurso: elegida(OPCIONES.bajaEnCurso),
  entranNuevos: elegida(OPCIONES.entranNuevos),
  divisionNuevos: elegida(OPCIONES.divisionNuevos),
}, { _id: false });

const FaseSchema = new mongoose.Schema({
  
  temporada: { type: mongoose.Schema.Types.ObjectId, ref: 'Temporada', required: true },

  nombre: { type: String, required: true, trim: true },
  tipo: { 
    type: String, 
    enum: ['grupo', 'liga', 'playoff', 'promocion', 'otro'], 
    default: 'otro',
    required: true 
  },
  estado: {
    type: String,
    enum: ['programada', 'en_curso', 'finalizada'],
    default: 'programada'
  },
  orden: { type: Number, required: true, default: 0 },
  descripcion: String,

  fechaInicio: { type: Date },
  fechaFin: { type: Date },

  // CONFIGURACIÓN Y REGLAMENTO DE LA FASE
  configuracion: {
    // Duración de cada tiempo en esta fase (minutos). null = la de la competencia.
    duracionTiempoMinutos: { type: Number, min: 1, max: 120, default: null },

    // Reglas de puntuación (Liga/Grupos)
    puntuacion: {
      victoria: { type: Number, default: 3 },
      empate: { type: Number, default: 1 },
      derrota: { type: Number, default: 0 },
      setGanado: { type: Number, default: 0 }, // Puntos extra por set ganado (opcional)
      perderPorW: { type: Number, default: 0 }, // Puntos si pierde por Walkover
      arbitroPresentado: { type: Number, default: 0 }, // Puntos extra por traer árbitro
      penalizacionNoArbitro: { type: Number, default: 0 }, // Puntos menos por no traer árbitro
    },
    
    // Equipos que ponen gente para arbitrar los partidos que no juegan. Cada elemento de `equipos`
    // es un equipo a designar y lo que le toca poner; cuál es sale del sorteo.
    arbitraje: {
      equipos: {
        type: [new mongoose.Schema({ puestos: [puestoArbitralSchema] }, { _id: false })],
        default: [],
        validate: { validator: entranEnElCuerpo, message: 'Los equipos designados piden más gente que lugares hay, o alguno no tiene puestos' },
      },
      sortearConFixture: { type: Boolean, default: false },
    },

    // Criterios de desempate en orden de prioridad
    // Ej: ['PUNTOS', 'DIF_SETS', 'SETS_FAVOR', 'CARA_A_CARA']
    criteriosDesempate: [
      {
        type: String,
        enum: ['PUNTOS', 'DIF_SETS', 'SETS_FAVOR', 'PUNTOS_FAVOR', 'DIF_PUNTOS', 'CARA_A_CARA', 'MENOS_TARJETAS'],
      }
    ],

    // Reglas de progresión a siguientes fases
    progresion: {
      clasificanDirecto: { type: Number, default: 0 }, // X primeros pasan
      mejoresAdicionales: {
        cantidad: { type: Number, default: 0 }, // Ej: el mejor 3ro
        posicion: { type: Number }, // De qué posición tomarlos
        criterio: { type: String, enum: ['global', 'por_grupo'] },
      },
      destinoGanadores: { type: mongoose.Schema.Types.ObjectId, ref: 'Fase' },
      destinoPerdedores: { type: mongoose.Schema.Types.ObjectId, ref: 'Fase' }, // Consolation bracket / Copa de Plata
      estrategiaSembrado: { 
        type: String, 
        enum: ['posicion_directa', 'manual', 'aleatorio'], 
        default: 'posicion_directa' 
      }
    },

    // Torneo con divisiones: cómo se mueven los equipos al terminarlo. null = sin reglas cargadas.
    // Se cambia por PUT /api/fases/:id/movimientos, que avisa si el torneo ya empezó.
    movimientos: { type: movimientosSchema, default: null },

    // Detalle de Playoff (si aplica)
    playoff: {
      formato: { type: String, enum: ['simple', 'doble_eliminacion'], default: 'simple' },
      idaYVuelta: { type: Boolean, default: false },
      tercerPuesto: { type: Boolean, default: false },
      rondasConConsolacion: [{ type: String }], // Ej: ['Octavos', 'Cuartos']
    }
  },

  // Quiénes pasaron a la fase que sigue la última vez que se cerró, en orden. Lo escribe
  // clasificacionService: si se reabre y cambia la tabla, sirve para saber a quién reemplazar.
  pasaron: {
    ganadores: [{ type: mongoose.Schema.Types.ObjectId, ref: 'ParticipacionTemporada' }],
    perdedores: [{ type: mongoose.Schema.Types.ObjectId, ref: 'ParticipacionTemporada' }],
  },

  // Cambios en `configuracion.movimientos` con el torneo ya empezado: quién, cuándo y qué había.
  cambiosDeReglas: [{
    _id: false,
    por: { type: String, ref: 'Usuario' },
    en: Date,
    antes: { type: movimientosSchema, default: null },
    despues: { type: movimientosSchema, default: null },
  }],

  // A dónde fue cada equipo al terminar este torneo, confirmado por la organización. Lo escribe
  // movimientosService; la edición siguiente arranca de acá.
  cambioDivisiones: {
    type: new mongoose.Schema({
      por: { type: String, ref: 'Usuario' },
      en: Date,
      equipos: [{
        _id: false,
        equipo: { type: mongoose.Schema.Types.ObjectId, ref: 'Equipo' },
        de: { type: String, default: null },
        a: { type: String, default: null }, // null = no sigue
        motivo: String,
      }],
    }, { _id: false }),
    default: null,
  },

  // Solo para tipo 'grupo' (Mantenido por compatibilidad, se puede migrar a configuracion.progresion)
  numeroClasificados: {
    type: Number,
    validate: {
      validator: function (val) {
        return this.tipo !== 'grupo' || (typeof val === 'number' && val >= 0);
      },
      message: 'numeroClasificados es obligatorio y debe ser >= 0 para fases tipo grupo.'
    }
  },


  // Para 'promocion' y 'playoff'
  faseOrigenA: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Fase',
    validate: {
      validator: function (val) {
        return ['promocion', 'playoff'].includes(this.tipo) || !val;
      },
      message: 'faseOrigenA solo debe usarse en fases de promoción o playoff'
    }
  }, 

  faseOrigenB: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Fase',
    validate: {
      validator: function (val) {
        return ['promocion', 'playoff'].includes(this.tipo) || !val;
      },
      message: 'faseOrigenB solo debe usarse en fases de promoción o playoff'
    }
  },

  creadoPor: {
    type: String,
    ref: 'Usuario',
    required: true
  },

  administradores: [
    {
      type: String,
      ref: 'Usuario',
    }
  ]
}, { timestamps: true });

export default mongoose.model('Fase', FaseSchema);