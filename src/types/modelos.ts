/* eslint-disable */
/**
 * ARCHIVO GENERADO — NO EDITAR A MANO.
 *
 * Lo produce `scripts/generarTipos.js` en el repo del backend a partir de los schemas de
 * Mongoose, y se copia a los 6 frontends. Cualquier cambio hecho acá se pierde en la próxima
 * corrida; si un tipo está mal, el que está mal es el schema.
 *
 * Para regenerarlo, desde el repo `overtime`:
 *     node scripts/generarTipos.js
 *
 * Las fechas son `string`: viajan como ISO en JSON. Los campos son opcionales salvo que el
 * schema los marque `required` o les dé un `default`, porque en esos casos siempre vienen.
 */

/**
 * Una referencia a otro documento. Según el endpoint viene como el id suelto o como el
 * documento entero populado, así que el consumidor tiene que angostarla antes de usarla:
 *
 *     const id = typeof partido.equipoLocal === 'string' ? partido.equipoLocal : partido.equipoLocal?._id;
 */
export type Ref<T> = string | T;

/* ---------- Uniones de los enums de los schemas ---------- */

export type Accion = 'mantenido' | 'corregido';
export type ActividadAbiertoA = 'cualquiera' | 'inscriptos' | 'solo_competencia';
export type ActividadRecurrenteAbiertoA = 'cualquiera' | 'inscriptos' | 'solo_competencia';
export type ActividadRecurrenteDiaSemana = 'lunes' | 'martes' | 'miercoles' | 'jueves' | 'viernes' | 'sabado' | 'domingo';
export type ActividadRecurrenteTipo = 'lod' | 'recreativo' | 'jornada' | 'evento' | 'taller' | 'entrenamiento';
export type ActividadRecurrenteTipoEntrenamiento = 'general' | 'fisico' | 'tactico' | 'tecnico' | 'amistoso_interno' | 'otro';
export type ActividadTipo = 'lod' | 'recreativo' | 'jornada' | 'evento' | 'taller';
export type AfiliacionCortadaPorLado = 'afiliado' | 'organizacion';
export type AfiliacionEstado = 'pendiente' | 'activa' | 'rechazada' | 'cancelada' | 'vencida' | 'cortada';
export type AfiliacionIniciadaPor = 'afiliado' | 'organizacion';
export type AfiliacionOrigen = 'equipo' | 'overtime';
export type AnfitrionaEstado = 'pendiente' | 'activa' | 'rechazada' | 'cancelada' | 'vencida' | 'terminada';
export type AsignacionPartidoEstado = 'activa' | 'revocada';
export type AsignacionPartidoPermisos = 'match.lineup' | 'match.sets' | 'match.resultado' | 'match.stats' | 'match.view_private' | 'match.video' | 'match.broadcast' | 'match.*';
export type AsignacionPartidoRol = 'planillero' | 'arbitro' | 'arbitro_segundo' | 'arbitro_linea' | 'cronometrista' | 'mesa' | 'transmision' | 'veedor';
export type AsistenciaEntrenamientoEstado = 'convocado' | 'presente' | 'tarde' | 'ausente' | 'justificado';
export type AsistenciaEntrenamientoMotivoFalta = 'lesion' | 'trabajo_estudio' | 'otro';
export type AsistenciaEntrenamientoRespuesta = 'sin_respuesta' | 'voy' | 'no_voy';
export type AuditoriaAccion = 'CREATE' | 'UPDATE' | 'DELETE' | 'APPROVE';
export type BajaEnCurso = 'pierde_lo_que_falta' | 'anula_sus_partidos' | 'segun_lo_jugado';
export type CertamenTipo = 'liga' | 'torneo' | 'otro';
export type CompetenciaCategoria = 'Masculino' | 'Femenino' | 'Mixto' | 'Libre';
export type CompetenciaEstado = 'programada' | 'en_curso' | 'finalizada' | 'cancelada' | 'en_creacion';
export type CompetenciaModalidad = 'Foam' | 'Cloth';
export type CompetenciaTipo = 'liga' | 'torneo' | 'otro';
export type ConvocatoriaEstado = 'borrador' | 'enviada' | 'cerrada';
export type CubreBaja = 'perdedor_promocion' | 'siguiente_de_abajo' | 'nadie';
export type DesignacionArbitralOrigen = 'manual' | 'sorteo';
export type DivisionNuevos = 'mas_baja' | 'organizacion';
export type Efecto = 'perdido' | 'anulado';
export type EjercicioObjetivo = 'tiro' | 'atrape' | 'bloqueo' | 'esquive' | 'transicion' | 'opening_rush' | 'fisico' | 'otro';
export type EntranNuevos = 'cada_torneo' | 'inicio_de_anio';
export type EntrenamientoEstado = 'programado' | 'realizado' | 'cancelado';
export type EntrenamientoTipo = 'general' | 'fisico' | 'tactico' | 'tecnico' | 'amistoso_interno' | 'otro';
export type EquipoCompetenciaEstado = 'suspendido' | 'aceptado' | 'baja';
export type EquipoPartidoResultado = 'ganado' | 'perdido' | 'empate' | 'pendiente';
export type EquipoTipo = 'club' | 'seleccion' | 'academia' | 'otro';
export type EstadisticasEquipoPartidoEstadoPublicacion = 'privada' | 'pendiente_aprobacion' | 'organizacion' | 'publica' | 'rechazada';
export type EstadisticasEquipoPartidoVisibilidadObjetivo = 'organizacion' | 'publica';
export type EstadisticasJugadorPartidoEstadoPublicacion = 'privada' | 'pendiente_aprobacion' | 'organizacion' | 'publica' | 'rechazada';
export type EstadisticasJugadorPartidoManualEstadoPublicacion = 'privada' | 'pendiente_aprobacion' | 'organizacion' | 'publica' | 'rechazada';
export type EstadisticasJugadorPartidoManualVisibilidadObjetivo = 'organizacion' | 'publica';
export type EstadisticasJugadorPartidoVisibilidadObjetivo = 'organizacion' | 'publica';
export type EstadisticasJugadorSetEstadoPublicacion = 'privada' | 'pendiente_aprobacion' | 'organizacion' | 'publica' | 'rechazada';
export type EstadisticasJugadorSetVisibilidadObjetivo = 'organizacion' | 'publica';
export type Estado = 'pendiente' | 'confirmado' | 'reclamado';
export type EstadoFisicoNivel = 'verde' | 'amarillo' | 'rojo';
export type EtapaStaffRol = 'jugador' | 'entrenador' | 'video_analista' | 'preparador_fisico' | 'community_manager' | 'sponsor_manager' | 'staff' | 'otro';
export type EtiquetasJugadorEtiquetas = 'corner' | 'center' | 'tirador' | 'catcher' | 'bloqueador' | 'simultaneo' | 'contraataque' | 'lider';
export type EventoSetMotivo = 'hit' | 'catch' | 'linea' | 'otro';
export type EventoSetOrigen = 'manual' | 'cv' | 'en_vivo';
export type EventoSetTipo = 'out' | 'reingreso' | 'cambio';
export type FaseCriterio = 'global' | 'por_grupo';
export type FaseCriteriosDesempate = 'PUNTOS' | 'DIF_SETS' | 'SETS_FAVOR' | 'PUNTOS_FAVOR' | 'DIF_PUNTOS' | 'CARA_A_CARA' | 'MENOS_TARJETAS';
export type FaseEstado = 'programada' | 'en_curso' | 'finalizada';
export type FaseEstrategiaSembrado = 'posicion_directa' | 'manual' | 'aleatorio';
export type FaseFormato = 'simple' | 'doble_eliminacion';
export type FaseTipo = 'grupo' | 'liga' | 'playoff' | 'promocion' | 'otro';
export type FeedbackTipo = 'sugerencia' | 'bug' | 'pregunta' | 'otro';
export type InvitacionStaffRoles = 'entrenador' | 'video_analista' | 'preparador_fisico' | 'organizador' | 'planillero' | 'arbitro';
export type InvitacionStaffTipo = 'equipo' | 'organizacion';
export type JugadorCompetenciaEstado = 'aceptado' | 'suspendido';
export type JugadorEquipoEstado = 'aceptado' | 'baja';
export type JugadorEquipoOrigen = 'equipo' | 'jugador';
export type JugadorEquipoRol = 'jugador' | 'entrenador';
export type JugadorFaseEstado = 'aceptado' | 'baja' | 'suspendido';
export type JugadorFaseRol = 'jugador' | 'entrenador';
export type JugadorGenero = 'masculino' | 'femenino' | 'otro';
export type JugadorPartidoEstado = 'aceptado' | 'baja' | 'suspendido';
export type JugadorPartidoRol = 'jugador' | 'entrenador';
export type JugadorTemporadaEstado = 'aceptado' | 'baja' | 'suspendido';
export type JugadorTemporadaRol = 'jugador' | 'entrenador';
export type KarmaLogType = 'positive' | 'negative' | 'no-show' | 'fair-play' | 'mvp';
export type Lado = 'local' | 'visitante';
export type Llave = 'ganadores' | 'perdedores' | 'gran_final';
export type LobbyBallType = 'Foam' | 'Cloth';
export type LobbyCategoria = 'Masculino' | 'Femenino' | 'Mixto' | 'Libre';
export type LobbyGenderPolicy = 'open' | 'male' | 'female' | 'mixed';
export type LobbyModalidad = 'Foam' | 'Cloth';
export type LobbyStatus = 'open' | 'full' | 'playing' | 'finished' | 'cancelled';
export type Lugar = 'convocado' | 'espera';
export type MatchPlayerOutcome = 'win' | 'loss' | 'draw';
export type MatchPlayerTeamColor = 'rojo' | 'azul';
export type MatchTeamColor = 'rojo' | 'azul';
export type MensajeChatEstado = 'visible' | 'reportado' | 'borrado';
export type MiembroEquipoEstado = 'invitado' | 'activo' | 'suspendido' | 'inactivo';
export type MiembroEquipoPermisos = 'stats.capture' | 'stats.edit' | 'stats.view_private' | 'players.view_private' | 'matches.manage' | 'lineup.manage' | 'trainings.manage' | 'members.manage' | 'team.settings.manage' | 'team.*';
export type MiembroEquipoRol = 'jugador' | 'entrenador' | 'video_analista' | 'preparador_fisico' | 'community_manager' | 'sponsor_manager' | 'staff' | 'otro';
export type MiembroEquipoRoles = 'jugador' | 'entrenador' | 'video_analista' | 'preparador_fisico' | 'community_manager' | 'sponsor_manager' | 'staff' | 'otro';
export type MiembroOrganizacionEstado = 'activo' | 'suspendido' | 'inactivo' | 'postulado';
export type MiembroOrganizacionRol = 'organizador' | 'video_analista' | 'planillero' | 'arbitro' | 'presidente' | 'secretario' | 'tesorero' | 'delegado' | 'coordinador' | 'staff';
export type MiembroOrganizacionRoles = 'organizador' | 'video_analista' | 'planillero' | 'arbitro' | 'presidente' | 'secretario' | 'tesorero' | 'delegado' | 'coordinador' | 'staff';
export type Motivo = 'time_out' | 'revision' | 'otro';
export type NotasRivalEstilo = 'contraataque' | 'posesion' | 'mixto';
export type NotificacionApp = 'manager' | 'dt' | 'organizaciones';
export type NotificacionTipo = 'entrenamiento-convocado' | 'entrenamiento-cambiado' | 'entrenamiento-respuesta' | 'entrenamiento-recordatorio' | 'convocatoria-convocado' | 'convocatoria-cambiada' | 'convocatoria-respuesta' | 'convocatoria-recordatorio' | 'solicitud-pendiente' | 'solicitud-resuelta' | 'arbitraje-asignado' | 'arbitraje-cambiado' | 'arbitraje-equipo' | 'arbitro-postulado' | 'arbitro-resuelto' | 'jornada-programada' | 'resultado-confirmar' | 'resultado-resuelto' | 'afiliacion-pedida' | 'afiliacion-resuelta' | 'afiliacion-cortada' | 'equipo-no-participa' | 'reglas-cambiadas' | 'anfitriona-pedida' | 'anfitriona-resuelta' | 'anfitriona-terminada' | 'organizacion-oculta';
export type Origen = 'inscripcion_web' | 'ranked' | 'partido' | 'manual';
export type Outcome = 'win' | 'loss' | 'draw';
export type ParticipacionTemporadaEstado = 'activo' | 'baja' | 'expulsado';
export type PartidoCategoria = 'Masculino' | 'Femenino' | 'Mixto' | 'Libre';
export type PartidoEstado = 'programado' | 'en_juego' | 'finalizado' | 'suspendido' | 'cancelado';
export type PartidoEtapa = 'treintaidosavos' | 'dieciseisavos' | 'octavos' | 'cuartos' | 'semifinal' | 'final' | 'tercer_puesto' | 'repechaje' | 'otro';
export type PartidoLlave = 'ganadores' | 'perdedores' | 'gran_final';
export type PartidoLocal = 'rojo' | 'azul';
export type PartidoModalidad = 'Foam' | 'Cloth';
export type PartidoModoEstadisticas = 'automatico' | 'manual';
export type PartidoModoVisualizacion = 'automatico' | 'manual' | 'mixto';
export type PartidoVisitante = 'rojo' | 'azul';
export type PedidoJugarEstado = 'nuevo' | 'contactado' | 'derivado' | 'vino' | 'volvio' | 'no_vino';
export type PedidoJugarExperiencia = 'nunca' | 'alguna_vez' | 'juego';
export type PedidoJugarOrigen = 'amigo' | 'redes' | 'buscador' | 'otro' | '';
export type PlanillaEquipoEstado = 'borrador' | 'pendiente_oficializacion' | 'oficializada' | 'rechazada';
export type PlanillaEquipoFuentePreferida = 'oficial' | 'planilla';
export type PlanillaEquipoModo = 'sets' | 'directa';
export type PlanillaEquipoTipoDuenio = 'equipo' | 'jugador' | 'organizacion';
export type PlanillaEquipoVisibilidadObjetivo = 'organizacion' | 'publica';
export type PlanillaPresenteRol = 'jugador' | 'entrenador';
export type PlanillaSetGanadorSet = 'local' | 'visitante' | 'empate' | 'pendiente';
export type PromocionEmpatada = 'cancha' | 'queda_el_de_arriba';
export type PropuestaIngestaEstado = 'propuesta' | 'aprobada' | 'rechazada' | 'cargada' | 'error';
export type PropuestaIngestaTipo = 'organizacion' | 'competencia' | 'temporada' | 'fase' | 'equipo' | 'jugador' | 'jugadorEquipo' | 'partido';
export type ReporteOrganizacionMotivo = 'se-hace-pasar' | 'no-existe' | 'contenido';
export type Respuesta = 'sin_respuesta' | 'voy' | 'no_voy';
export type RespuestaPrevia = 'voy' | 'no_voy';
export type Rol = 'arbitro' | 'arbitro_segundo' | 'arbitro_linea' | 'cronometrista' | 'planillero' | 'mesa';
export type SetPartidoEstadoSet = 'en_juego' | 'finalizado';
export type SetPartidoGanadorSet = 'local' | 'visitante' | 'empate' | 'pendiente';
export type Slot = 'local' | 'visitante';
export type SolicitudEdicionEscaladaPor = 'sin_respuesta' | 'desacuerdo';
export type SolicitudEdicionEstado = 'pendiente' | 'aceptado' | 'rechazado' | 'cancelado';
export type SolicitudEdicionTipo = 'jugador-equipo-editar' | 'jugador-equipo-crear' | 'jugador-equipo-eliminar' | 'contratoEquipoCompetencia' | 'participacion-temporada-crear' | 'participacion-temporada-actualizar' | 'participacion-temporada-eliminar' | 'jugador-temporada-crear' | 'jugador-temporada-actualizar' | 'jugador-temporada-eliminar' | 'resultadoPartido' | 'editarPartidoCompetencia' | 'editarPartidoVideo' | 'resultadoSet' | 'estadisticasJugadorSet' | 'estadisticasJugadorPartido' | 'estadisticasEquipoPartido' | 'estadisticasEquipoSet' | 'estadisticas-set-propuesta' | 'estadisticas-partido-propuesta' | 'estadisticasJugadorSet-lote' | 'planilla-equipo-oficializacion' | 'usuario-crear-jugador' | 'usuario-crear-equipo' | 'usuario-crear-organizacion' | 'usuario-solicitar-admin-jugador' | 'usuario-solicitar-admin-equipo' | 'usuario-solicitar-admin-organizacion' | 'jugador-claim' | 'sede-reclamar';
export type TargetRole = 'host' | 'rivalCaptain' | 'official';
export type Team = 'A' | 'B' | 'none';
export type TeamColor = 'rojo' | 'azul';
export type TemporadaEstado = 'en_creacion' | 'en_curso' | 'finalizada';
export type Tipo = 'inicio' | 'pausa' | 'reanuda' | 'ajuste' | 'cambio_tiempo';
export type TipoTestMejorEs = 'mayor' | 'menor' | 'neutro';
export type TokenUsuarioTipo = 'reset-password' | 'verificacion-email';
export type Type = 'principal' | 'secundario' | 'linea';
export type UsoDiarioApp = 'public' | 'manager' | 'dt' | 'organizaciones' | 'partido' | 'admin';
export type Usos = 'local' | 'jornadas' | 'eventos' | 'actividades';
export type UsuarioProvider = 'firebase' | 'local';
export type UsuarioRol = 'lector' | 'editor' | 'admin';
export type Winner = 'A' | 'B' | 'empate';

/* ---------- Documentos ---------- */

export interface Actividad {
  nombre: string;
  tipo: ActividadTipo;
  sede: Ref<Sede> | null;
  ubicacion: string;
  organizacion: Ref<Organizacion> | null;
  origenRecurrente: Ref<ActividadRecurrente> | null;
  fechaInicio: string;
  fechaFin: string;
  abiertoA: ActividadAbiertoA;
  permiteEspectadores: boolean;
  descripcion: string;
  visibilidadPublica: boolean;
  jugadores?: Array<{
    jugador: Ref<Jugador>;
    inscripto: boolean;
    presente: boolean;
    origen: Origen;
    inscritoEn: string | null;
    presenteEn: string | null;
    _id: string;
    }>;
  programa: {
    minutosPorPartido: number;
    lugares?: Array<{
    sede: Ref<Sede> | null;
    ubicacion: string;
    canchas?: Array<string>;
    }>;
    revision: number;
    avisado?: Array<{
    partido: Ref<Partido>;
    fecha: string;
    cancha: string | null;
    lugar: string;
    }>;
    avisadaEn: string | null;
    } | null;
  creadoPor: string;
  administradores?: Array<string>;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ActividadRecurrente {
  nombre: string;
  tipo: ActividadRecurrenteTipo;
  sede: Ref<Sede> | null;
  ubicacion: string;
  organizacion: Ref<Organizacion> | null;
  equipo: Ref<Equipo> | null;
  abierto: boolean;
  tipoEntrenamiento: ActividadRecurrenteTipoEntrenamiento;
  zonaHoraria: string | null;
  desde: string | null;
  hasta: string | null;
  excepciones: Array<string>;
  diaSemana: ActividadRecurrenteDiaSemana;
  horaInicio: string;
  horaFin: string;
  abiertoA: ActividadRecurrenteAbiertoA;
  permiteEspectadores: boolean;
  descripcion: string;
  visibilidadPublica: boolean;
  activa: boolean;
  creadoPor: string;
  administradores?: Array<string>;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Afiliacion {
  organizacion: Ref<Organizacion>;
  equipo: Ref<Equipo> | null;
  afiliada: Ref<Organizacion> | null;
  estado: AfiliacionEstado;
  iniciadaPor: AfiliacionIniciadaPor;
  pedidaPor: string;
  vence: string;
  respondidaPor: string | null;
  respondidaEn: string | null;
  cortadaPor: string | null;
  cortadaPorLado: AfiliacionCortadaPorLado | null;
  cortadaEn: string | null;
  oculta?: {
    afiliado?: {
      actividades: boolean;
      sedes: boolean;
    };
    organizacion?: {
      actividades: boolean;
      sedes: boolean;
    };
  };
  gestion?: {
    activa: boolean;
    origen: AfiliacionOrigen | null;
    por: string | null;
    desde: string | null;
    hasta: string | null;
  };
  clave: string;
  vigente: boolean;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Anfitriona {
  edicion: Ref<Edicion> | null;
  temporada: Ref<Temporada> | null;
  duenia: Ref<Organizacion>;
  anfitriona: Ref<Organizacion>;
  estado: AnfitrionaEstado;
  pedidaPor: string;
  vence: string;
  respondidaPor: string | null;
  respondidaEn: string | null;
  terminadaPor: string | null;
  terminadaEn: string | null;
  clave: string;
  vigente: boolean;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AsignacionPartido {
  usuarioId: string;
  partido?: Ref<Partido>;
  fase?: Ref<Fase>;
  rol: AsignacionPartidoRol;
  equipo: Ref<Equipo> | null;
  permisos?: Array<AsignacionPartidoPermisos>;
  estado: AsignacionPartidoEstado;
  desde: string;
  hasta?: string;
  notas: string;
  creadoPor: string;
  actualizadoPor?: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AsistenciaEntrenamiento {
  entrenamiento: Ref<Entrenamiento>;
  jugador: Ref<Jugador>;
  estado: AsistenciaEntrenamientoEstado;
  respuesta: AsistenciaEntrenamientoRespuesta;
  respuestaMotivo: string;
  respondidoEn: string | null;
  motivoFalta: AsistenciaEntrenamientoMotivoFalta | null;
  minutosTarde: number;
  notas: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Auditoria {
  usuario: Ref<Usuario>;
  entidad: string;
  entidadId: string;
  accion: AuditoriaAccion;
  cambios?: {
    before?: unknown;
    after?: unknown;
  };
  ip?: string;
  userAgent?: string;
  timestamp: string;
  _id: string;
}

export interface CanalTv {
  nombre: string;
  slug: string;
  descripcion: string;
  orden: number;
  activo: boolean;
  organizacion: Ref<Organizacion> | null;
  ocultoPorAdmin: boolean;
  habilitado: boolean;
  equiposExcluidos?: Array<Ref<Equipo>>;
  competenciasExcluidas?: Array<Ref<Competencia>>;
  destacados?: Array<Ref<Video>>;
  videos?: Array<Ref<Video>>;
  competencias?: Array<Ref<Competencia>>;
  fuentesYoutube: Array<{
    channelId: string;
    nombre: string;
    vivos: boolean;
    }>;
  vivosAsignados: Array<string>;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CanalYoutube {
  channelId: string;
  nombre: string;
  vivosEnTv: boolean;
  creadoPor: string | null;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Certamen {
  nombre: string;
  descripcion: string;
  tipo: CertamenTipo;
  foto: string | null;
  organizacion: Ref<Organizacion>;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Competencia {
  nombre?: string;
  descripcion?: string;
  organizacion: Ref<Organizacion>;
  certamen: Ref<Certamen> | null;
  modalidad: CompetenciaModalidad;
  categoria: CompetenciaCategoria;
  tipo: CompetenciaTipo;
  foto?: string;
  fechaInicio: string;
  fechaFin?: string;
  estado: CompetenciaEstado;
  creadoPor: string;
  administradores?: Array<string>;
  duracionTiempoMinutos: number | null;
  rankedEnabled: boolean;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ConfirmacionResultado {
  partido: Ref<Partido>;
  competencia: Ref<Competencia>;
  marcadorLocal: number;
  marcadorVisitante: number;
  local: {
    equipo: Ref<Equipo>;
    estado: Estado;
    motivo: string;
    por: string | null;
    en: string | null;
    };
  visitante: {
    equipo: Ref<Equipo>;
    estado: Estado;
    motivo: string;
    por: string | null;
    en: string | null;
    };
  vence: string;
  resolucion: {
    accion: Accion;
    nota: string;
    por: string | null;
    en: string;
    } | null;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Convocatoria {
  equipo: Ref<Equipo>;
  partido: Ref<Partido>;
  estado: ConvocatoriaEstado;
  jugadores: Array<{
    jugador: Ref<Jugador>;
    lugar: Lugar;
    respuesta: Respuesta;
    motivo: string;
    respondidoEn: string | null;
    porStaff: boolean;
    respuestaPrevia: RespuestaPrevia | null;
    }>;
  indicaciones: string;
  compartirRival: boolean;
  enviadaEn: string | null;
  fechaPartido: string | null;
  lugarPartido: string;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface DesignacionArbitral {
  partido: Ref<Partido>;
  equipo: Ref<Equipo>;
  puestos: Array<{
    rol: Rol;
    cantidad: number;
    }>;
  origen: DesignacionArbitralOrigen;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Edicion {
  certamen: Ref<Certamen>;
  nombre: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Ejercicio {
  equipo: Ref<Equipo>;
  nombre: string;
  objetivo: EjercicioObjetivo;
  minutos: number;
  descripcion: string;
  activo: boolean;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Entrenamiento {
  equipo: Ref<Equipo>;
  fecha: string;
  duracionMinutos: number;
  lugar: string;
  sede: Ref<Sede> | null;
  tipo: EntrenamientoTipo;
  estado: EntrenamientoEstado;
  titulo: string;
  notas: string;
  ejercicios: Array<{
    ejercicio: Ref<Ejercicio>;
    minutos: number;
    }>;
  cierre?: {
    bien: string;
    mal: string;
  };
  origenRecurrente: Ref<ActividadRecurrente> | null;
  diaOriginal: string | null;
  modificado: boolean;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Equipo {
  nombre: string;
  escudo?: string;
  foto?: string;
  colores: Array<string>;
  fechaFormacion?: string;
  fechaDisolucion?: string;
  tipo: EquipoTipo;
  esSeleccionNacional: boolean;
  pais: string;
  descripcion: string;
  sitioWeb: string;
  redesSociales?: {
    instagram: string;
    facebook: string;
    twitter: string;
    tiktok: string;
    youtube: string;
  };
  verificado: boolean;
  verificadoPor: string | null;
  verificadoEn: string | null;
  contactoVerificacion?: {
    email: string;
    whatsapp: string;
    instagram: string;
    otro: string;
    };
  verificacionSolicitadaEn: string | null;
  creadoPor: string;
  administradores?: Array<string>;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EquipoCompetencia {
  nombre?: string;
  equipo: Ref<Equipo>;
  competencia: Ref<Competencia>;
  estado: EquipoCompetenciaEstado;
  solicitadoPor?: string;
  creadoPor: string;
  administradores?: Array<string>;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EquipoPartido {
  partido: Ref<Partido>;
  equipo: Ref<Equipo>;
  equipoCompetencia?: Ref<EquipoCompetencia>;
  participacionTemporada?: Ref<ParticipacionTemporada>;
  participacionFase?: Ref<ParticipacionFase>;
  esLocal: boolean;
  sePresento: boolean;
  descalificado: boolean;
  puntosObtenidos: number;
  resultado: EquipoPartidoResultado;
  observaciones?: string;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EstadisticasEquipoPartido {
  partido: Ref<Partido>;
  equipo: Ref<Equipo>;
  equipoPartido?: Ref<EquipoPartido>;
  throws: number | null;
  hits: number | null;
  outs: number | null;
  catches: number | null;
  calculado: boolean;
  estadoPublicacion: EstadisticasEquipoPartidoEstadoPublicacion;
  solicitudPublicacion?: Ref<SolicitudEdicion>;
  visibilidadObjetivo: EstadisticasEquipoPartidoVisibilidadObjetivo;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EstadisticasJugadorPartido {
  jugadorPartido: Ref<JugadorPartido>;
  throws: number;
  hits: number;
  outs: number;
  catches: number;
  fuente: string;
  ultimaActualizacion: string;
  setsCalculados: number;
  estadoPublicacion: EstadisticasJugadorPartidoEstadoPublicacion;
  solicitudPublicacion?: Ref<SolicitudEdicion>;
  visibilidadObjetivo: EstadisticasJugadorPartidoVisibilidadObjetivo;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EstadisticasJugadorPartidoManual {
  jugadorPartido: Ref<JugadorPartido>;
  throws: number;
  hits: number;
  outs: number;
  catches: number;
  fuente: string;
  ultimaActualizacion: string;
  notas?: string;
  version: number;
  estadoPublicacion: EstadisticasJugadorPartidoManualEstadoPublicacion;
  solicitudPublicacion?: Ref<SolicitudEdicion>;
  visibilidadObjetivo: EstadisticasJugadorPartidoManualVisibilidadObjetivo;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EstadisticasJugadorSet {
  set: Ref<SetPartido>;
  jugadorPartido: Ref<JugadorPartido>;
  jugador: Ref<Jugador>;
  equipo: Ref<Equipo>;
  throws: number;
  hits: number;
  outs: number;
  catches: number;
  survive: boolean;
  estadoPublicacion: EstadisticasJugadorSetEstadoPublicacion;
  solicitudPublicacion?: Ref<SolicitudEdicion>;
  visibilidadObjetivo: EstadisticasJugadorSetVisibilidadObjetivo;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EstadoFisico {
  equipo: Ref<Equipo>;
  jugador: Ref<Jugador>;
  fecha: string;
  nivel: EstadoFisicoNivel;
  nota: string;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EtapaStaff {
  equipo: Ref<Equipo>;
  usuarioId: string;
  rol: EtapaStaffRol;
  desde: string;
  hasta: string | null;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EtiquetasJugador {
  equipo: Ref<Equipo>;
  jugador: Ref<Jugador>;
  etiquetas?: Array<EtiquetasJugadorEtiquetas>;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EvaluacionTecnica {
  equipo: Ref<Equipo>;
  jugador: Ref<Jugador>;
  fecha: string;
  tiro: number | null;
  atrape: number | null;
  bloqueo: number | null;
  esquive: number | null;
  lectura: number | null;
  notas: string;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EventoSet {
  partido: Ref<Partido>;
  setPartido: Ref<SetPartido> | null;
  planillaSet: Ref<PlanillaSet> | null;
  t: number;
  tipo: EventoSetTipo;
  jugador: Ref<Jugador>;
  equipo: Ref<Equipo>;
  motivo: EventoSetMotivo | null;
  por: Ref<Jugador> | null;
  entra: Ref<Jugador> | null;
  origen: EventoSetOrigen;
  hora: string | null;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Fase {
  temporada: Ref<Temporada>;
  nombre: string;
  tipo: FaseTipo;
  estado: FaseEstado;
  orden: number;
  descripcion?: string;
  fechaInicio?: string;
  fechaFin?: string;
  configuracion?: {
    duracionTiempoMinutos: number | null;
    puntuacion?: {
      victoria: number;
      empate: number;
      derrota: number;
      setGanado: number;
      perderPorW: number;
      arbitroPresentado: number;
      penalizacionNoArbitro: number;
    };
    arbitraje?: {
      equipos: Array<{
    puestos?: Array<{
    rol: Rol;
    cantidad: number;
    }>;
    }>;
      sortearConFixture: boolean;
    };
    criteriosDesempate?: Array<FaseCriteriosDesempate>;
    progresion?: {
      clasificanDirecto: number;
      mejoresAdicionales?: {
        cantidad: number;
        posicion?: number;
        criterio?: FaseCriterio;
      };
      destinoGanadores?: Ref<Fase>;
      destinoPerdedores?: Ref<Fase>;
      estrategiaSembrado: FaseEstrategiaSembrado;
    };
    movimientos: {
    descienden: number;
    ascienden: number;
    promocion: number;
    promocionEmpatada: PromocionEmpatada;
    cubreBaja: CubreBaja;
    bajaEnCurso: BajaEnCurso;
    entranNuevos: EntranNuevos;
    divisionNuevos: DivisionNuevos;
    } | null;
    playoff?: {
      formato: FaseFormato;
      idaYVuelta: boolean;
      tercerPuesto: boolean;
      rondasConConsolacion?: Array<string>;
    };
  };
  pasaron?: {
    ganadores?: Array<Ref<ParticipacionTemporada>>;
    perdedores?: Array<Ref<ParticipacionTemporada>>;
  };
  cambiosDeReglas?: Array<{
    por?: string;
    en?: string;
    antes: {
    descienden: number;
    ascienden: number;
    promocion: number;
    promocionEmpatada: PromocionEmpatada;
    cubreBaja: CubreBaja;
    bajaEnCurso: BajaEnCurso;
    entranNuevos: EntranNuevos;
    divisionNuevos: DivisionNuevos;
    } | null;
    despues: {
    descienden: number;
    ascienden: number;
    promocion: number;
    promocionEmpatada: PromocionEmpatada;
    cubreBaja: CubreBaja;
    bajaEnCurso: BajaEnCurso;
    entranNuevos: EntranNuevos;
    divisionNuevos: DivisionNuevos;
    } | null;
    }>;
  cambioDivisiones: {
    por?: string;
    en?: string;
    equipos?: Array<{
    equipo?: Ref<Equipo>;
    de: string | null;
    a: string | null;
    motivo?: string;
    }>;
    } | null;
  numeroClasificados?: number;
  faseOrigenA?: Ref<Fase>;
  faseOrigenB?: Ref<Fase>;
  creadoPor: string;
  administradores?: Array<string>;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Feedback {
  message: string;
  tipo: FeedbackTipo;
  page?: string;
  userUid?: string;
  userName?: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Formacion {
  equipo: Ref<Equipo>;
  nombre: string;
  jugadores?: Array<Ref<Jugador>>;
  notas: string;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface InvitacionJugador {
  jugador: Ref<Jugador>;
  tokenHash: string;
  creadoPor: string;
  expiresAt: string;
  usedAt: string | null;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface InvitacionStaff {
  tipo: InvitacionStaffTipo;
  entidad: string;
  admin: boolean;
  roles?: Array<InvitacionStaffRoles>;
  competencias?: Array<Ref<Competencia>>;
  nota: string;
  tokenHash: string;
  creadoPor: string;
  expiresAt: string;
  usedAt: string | null;
  usadoPor: string | null;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Jugador {
  nombre: string;
  tag?: string;
  alias?: string;
  genero: JugadorGenero;
  foto?: string;
  nacionalidad: string;
  userId: string | null;
  perfilReclamado: boolean;
  creadoPor: string;
  administradores?: Array<string>;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface JugadorCompetencia {
  jugador: Ref<Jugador>;
  competencia: Ref<Competencia>;
  estado: JugadorCompetenciaEstado;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface JugadorEquipo {
  jugador: Ref<Jugador>;
  equipo: Ref<Equipo>;
  desde?: string;
  hasta?: string;
  estado: JugadorEquipoEstado;
  rol: JugadorEquipoRol;
  solicitadoPor?: string;
  origen: JugadorEquipoOrigen;
  fechaSolicitud: string;
  fechaAceptacion?: string;
  motivoRechazo?: string;
  foto?: string;
  creadoPor: string;
  administradores?: Array<string>;
  nombreJugadorEquipo?: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface JugadorFase {
  jugadorTemporada: Ref<JugadorTemporada>;
  participacionFase: Ref<ParticipacionFase>;
  jugador: Ref<Jugador>;
  estado: JugadorFaseEstado;
  rol: JugadorFaseRol;
  creadoPor: Ref<Usuario>;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface JugadorPartido {
  partido: Ref<Partido>;
  jugador: Ref<Jugador>;
  jugadorEquipo?: Ref<JugadorEquipo>;
  jugadorCompetencia?: Ref<JugadorCompetencia>;
  jugadorTemporada?: Ref<JugadorTemporada>;
  equipo: Ref<Equipo>;
  equipoPartido?: Ref<EquipoPartido>;
  estado: JugadorPartidoEstado;
  rol: JugadorPartidoRol;
  numero?: number;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface JugadorTemporada {
  jugadorEquipo: Ref<JugadorEquipo>;
  jugador: Ref<Jugador>;
  participacionTemporada: Ref<ParticipacionTemporada>;
  desde: string;
  hasta?: string;
  estado: JugadorTemporadaEstado;
  rol: JugadorTemporadaRol;
  numeroCamiseta?: number;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface KarmaLog {
  targetPlayer: Ref<Jugador>;
  fromUser: string;
  lobbyId: Ref<Lobby>;
  type: KarmaLogType;
  points: number;
  comment?: string;
  createdAt: string;
  _id: string;
  updatedAt: string;
}

export interface Lobby {
  host: string;
  title: string;
  description?: string;
  modalidad: LobbyModalidad;
  categoria: LobbyCategoria;
  location?: {
    name: string;
    coordinates?: {
      lat: number;
      lng: number;
    };
    address?: string;
  };
  scheduledDate: string;
  maxPlayers: number;
  requireOfficial: boolean;
  genderPolicy: LobbyGenderPolicy;
  status: LobbyStatus;
  players?: Array<{
    player?: Ref<Jugador>;
    userUid?: string;
    team: Team;
    joinedAt: string;
    confirmed: boolean;
    isAFK: boolean;
    _id: string;
    }>;
  officials?: Array<{
    player?: Ref<Jugador>;
    userUid?: string;
    type: Type;
    confirmed: boolean;
    _id: string;
    }>;
  matchData?: {
    sets?: Array<{
    winner?: Winner;
    scoreA?: number;
    scoreB?: number;
    timestamp: string;
    _id: string;
    }>;
    duration?: number;
    ballType?: LobbyBallType;
  };
  result?: {
    scoreA: number;
    scoreB: number;
    submittedBy?: string;
    confirmedByHost: boolean;
    confirmedByOpponent: boolean;
    validatedByOfficial: boolean;
    disputed: boolean;
  };
  rivalCaptainUid?: string;
  cancelRequest?: {
    hostRequested: boolean;
    rivalConfirmed: boolean;
  };
  votedUsers?: Array<string>;
  authorityInactivityReports?: Array<{
    fromUser?: string;
    targetRole?: TargetRole;
    timestamp: string;
    _id: string;
    }>;
  matchId?: Ref<Partido>;
  actividad: Ref<Actividad> | null;
  appliedMultiplier?: number;
  avgKarma?: number;
  createdAt: string;
  updatedAt: string;
  _id: string;
}

export interface MatchPlayer {
  partidoId: Ref<Partido>;
  playerId: Ref<Jugador>;
  teamColor?: MatchPlayerTeamColor;
  preRating?: number;
  postRating?: number;
  delta?: number;
  win?: boolean;
  outcome?: MatchPlayerOutcome;
  isAFK: boolean;
  competenciaId?: Ref<Competencia>;
  temporadaId?: Ref<Temporada>;
  modalidad?: string;
  categoria?: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MatchTeam {
  partidoId: Ref<Partido>;
  color: MatchTeamColor;
  players?: Array<Ref<Jugador>>;
  averagePreRating?: number;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MeGustaTv {
  item: string;
  usuario: string;
  createdAt: string;
  _id: string;
}

export interface MensajeChat {
  sala: string;
  usuario: string;
  nombre: string;
  texto: string;
  reportes: Array<string>;
  estado: MensajeChatEstado;
  createdAt: string;
  _id: string;
}

export interface MiembroEquipo {
  equipo: Ref<Equipo>;
  usuarioId: string;
  rol: MiembroEquipoRol;
  roles?: Array<MiembroEquipoRoles>;
  permisos?: Array<MiembroEquipoPermisos>;
  estado: MiembroEquipoEstado;
  notas: string;
  creadoPor: string;
  actualizadoPor?: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MiembroOrganizacion {
  organizacion: Ref<Organizacion>;
  usuarioId: string;
  rol: MiembroOrganizacionRol;
  roles?: Array<MiembroOrganizacionRoles>;
  permisos?: Array<string>;
  estado: MiembroOrganizacionEstado;
  notas?: string;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface NotasRival {
  equipo: Ref<Equipo>;
  rival: Ref<Equipo>;
  jugadorPeligroso: string;
  openingRush: string;
  estilo: NotasRivalEstilo | null;
  notas: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Notificacion {
  usuario: string;
  tipo: NotificacionTipo;
  titulo: string;
  mensaje: string;
  link: string;
  app: NotificacionApp;
  entidad: string | null;
  entidadId: string | null;
  leida: boolean;
  createdAt: string;
  _id: string;
}

export interface Organizacion {
  nombre: string;
  descripcion?: string;
  logo?: string;
  sitioWeb?: string;
  videoFondoUrl: string;
  redesSociales?: {
    instagram: string;
    facebook: string;
    twitter: string;
    tiktok: string;
    youtube: string;
  };
  creadoPor: string;
  administradores?: Array<string>;
  verificada: boolean;
  activa: boolean;
  nueva: boolean;
  miembrosPublicos: boolean;
  requiereInvitacion: boolean;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ParticipacionFase {
  participacionTemporada: Ref<ParticipacionTemporada>;
  fase: Ref<Fase>;
  grupo: string | null;
  division: string | null;
  puntos: number;
  partidosJugados: number;
  partidosGanados: number;
  partidosPerdidos: number;
  partidosEmpatados: number;
  diferenciaPuntos: number;
  clasificado: boolean;
  eliminado: boolean;
  seed: number | null;
  posicion: number | null;
  baja: {
    efecto: Efecto;
    por?: string;
    en?: string;
    } | null;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ParticipacionTemporada {
  equipo: Ref<Equipo>;
  temporada: Ref<Temporada>;
  estado: ParticipacionTemporadaEstado;
  observaciones: string;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Partido {
  competencia?: Ref<Competencia>;
  temporada?: Ref<Temporada>;
  fase?: Ref<Fase>;
  etapa: PartidoEtapa | null;
  grupo: string | null;
  division: string | null;
  jornada: string | null;
  llave: PartidoLlave | null;
  ronda: number | null;
  posicionBracket: number;
  condicional: boolean;
  avanzaGanadorA: {
    llave: Llave;
    ronda: number;
    posicion: number;
    slot: Slot;
    partido?: Ref<Partido>;
    } | null;
  avanzaPerdedorA: {
    llave: Llave;
    ronda: number;
    posicion: number;
    slot: Slot;
    partido?: Ref<Partido>;
    } | null;
  nombrePartido?: string;
  videoUrl: string;
  videos: Array<{
    youtubeId: string;
    etiqueta: string;
    duracion: number | null;
    tramos: Array<{
    cam: Array<number>;
    d: number;
    }>;
    _id: string;
    }>;
  ventana: {
    desde: number | null;
    hasta: number | null;
    origen: 'manual' | 'cv' | 'en_vivo';
    confirmado: boolean;
    horaDesde?: string;
    horaHasta?: string;
    } | null;
  relojEnVivo: {
    ancla: string;
    segundo: number;
    alineado: boolean;
    } | null;
  modalidad: PartidoModalidad;
  categoria: PartidoCategoria;
  fecha: string;
  fechaConfirmada: boolean;
  ubicacion?: string;
  cancha: string | null;
  sede: Ref<Sede> | null;
  actividad: Ref<Actividad> | null;
  equipoLocal?: Ref<Equipo>;
  equipoVisitante?: Ref<Equipo>;
  participacionFaseLocal?: Ref<ParticipacionFase>;
  participacionFaseVisitante?: Ref<ParticipacionFase>;
  marcadorLocal: number;
  marcadorVisitante: number;
  marcadorModificadoManualmente: boolean;
  duracionTiempoMinutos: number | null;
  relojJuego: Array<{
    tipo: Tipo;
    periodo: number;
    hora: string;
    restante: number;
    corriendo?: boolean;
    motivo?: Motivo;
    lado?: Lado;
    }>;
  timerMatchValue: number;
  timerMatchRunning: boolean;
  timerMatchLastUpdate: string;
  period: number;
  modoEstadisticas: PartidoModoEstadisticas;
  modoVisualizacion: PartidoModoVisualizacion;
  creadoPor: string;
  administradores?: Array<string>;
  estado: PartidoEstado;
  baja: {
    equipo: Ref<Equipo>;
    efecto: Efecto;
    estadoAntes: string;
    } | null;
  isRanked: boolean;
  rankedMeta?: {
    applied: boolean;
    appliedAt?: string;
    modalidad?: string;
    categoria?: string;
    teamColors?: {
      local?: PartidoLocal;
      visitante?: PartidoVisitante;
    };
    temporadaId?: Ref<Temporada>;
    afkPlayers?: Array<Ref<Jugador>>;
    startTime?: string;
    endTime?: string;
    matchDuration: number;
    setDuration: number;
    suddenDeathLimit: number;
    useSuddenDeath?: boolean;
    autoPauseGlobal?: boolean;
    enableCountdown?: boolean;
    enableWhistle?: boolean;
    voiceVolume?: number;
    buzzerVolume?: number;
    voiceRate?: number;
    voiceIndex?: number;
    multiplicador?: number;
    snapshot?: {
      players?: Array<{
    player?: Ref<Jugador>;
    pre?: number;
    post?: number;
    delta?: number;
    teamColor?: TeamColor;
    _id: string;
    }>;
      teamAverages?: {
        rojo?: number;
        azul?: number;
      };
    };
  };
  ratingDeltas?: Array<{
    player?: Ref<Jugador>;
    delta?: number;
    _id: string;
    }>;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface PedidoJugar {
  nombre: string;
  telefono: string;
  zona: string;
  actividad: {
    id: string;
    nombre: string;
    dia: string;
    horaInicio: string;
    organiza: string;
    } | null;
  experiencia: PedidoJugarExperiencia;
  dias: string;
  sede: Ref<Sede> | null;
  origen: PedidoJugarOrigen;
  estado: PedidoJugarEstado;
  nota: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface PlanillaEquipo {
  partido: Ref<Partido>;
  tipoDuenio: PlanillaEquipoTipoDuenio;
  equipo?: Ref<Equipo>;
  jugador?: Ref<Jugador>;
  organizacion?: Ref<Organizacion>;
  modo: PlanillaEquipoModo;
  estado: PlanillaEquipoEstado;
  visibilidadObjetivo: PlanillaEquipoVisibilidadObjetivo;
  solicitudOficializacion?: Ref<SolicitudEdicion>;
  fuentePreferida: PlanillaEquipoFuentePreferida;
  aporte?: {
    estado: 'pendiente' | 'aceptado' | 'descartado';
    equipo: Ref<Equipo>;
    fecha: string;
    resueltoPor?: string;
    fechaResolucion?: string;
    motivo?: string;
    };
  videos: Array<{
    youtubeId: string;
    etiqueta: string;
    duracion: number | null;
    tramos: Array<{
    cam: Array<number>;
    d: number;
    }>;
    _id: string;
    }>;
  ventana: {
    desde: number | null;
    hasta: number | null;
    origen: 'manual' | 'cv' | 'en_vivo';
    confirmado: boolean;
    horaDesde?: string;
    horaHasta?: string;
    } | null;
  notas?: string;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface PlanillaEstadistica {
  planilla: Ref<PlanillaEquipo>;
  planillaSet: Ref<PlanillaSet> | null;
  planillaPresente: Ref<PlanillaPresente>;
  throws: number;
  hits: number;
  outs: number;
  catches: number;
  survive: boolean;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface PlanillaPresente {
  planilla: Ref<PlanillaEquipo>;
  jugador: Ref<Jugador>;
  equipo?: Ref<Equipo>;
  jugadorPartido: Ref<JugadorPartido> | null;
  numero?: number;
  rol: PlanillaPresenteRol;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface PlanillaSet {
  planilla: Ref<PlanillaEquipo>;
  numeroSet: number;
  ganadorSet: PlanillaSetGanadorSet;
  setPartido: Ref<SetPartido> | null;
  tiempo: {
    desde: number;
    hasta: number;
    origen: 'manual' | 'cv' | 'en_vivo';
    confirmado: boolean;
    horaDesde?: string;
    horaHasta?: string;
    } | null;
  alineacion: Array<{
    jugador: Ref<Jugador>;
    equipo: Ref<Equipo>;
    }>;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface PlayerRating {
  playerId: Ref<Jugador>;
  competenciaId?: Ref<Competencia>;
  temporadaId?: Ref<Temporada>;
  modalidad?: string;
  categoria?: string;
  rating: number;
  matchesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  lastDelta: number;
  updatedAt: string;
  meta?: unknown;
  _id: string;
  createdAt?: string;
}

export interface PropuestaIngesta {
  tipo: PropuestaIngestaTipo;
  lote: string;
  bloque: string;
  datosPropuestos: unknown;
  entidadExistente: string | null;
  candidatos: Array<{
    entidad: string;
    score: number;
    }>;
  fuente: {
    conector: string;
    tipo: 'csv' | 'xlsx' | 'api' | 'web' | 'pdf' | 'manual';
    uri?: string;
    ubicacion?: string;
    capturadoEn: string;
    };
  confianza: number;
  motivosConfianza?: Array<string>;
  claveIdempotencia: string;
  estado: PropuestaIngestaEstado;
  revisadoPor?: string;
  revisadoEn?: string;
  motivoRechazo?: string;
  destinoId: string | null;
  solicitudEdicionId: Ref<SolicitudEdicion> | null;
  cargadaEn?: string;
  error?: string;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RatingPeriodo {
  playerId: Ref<Jugador>;
  competenciaId: Ref<Competencia> | null;
  periodo: string;
  modalidad?: string;
  categoria?: string;
  ratingInicial: number;
  rating: number;
  matchesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  lastDelta: number;
  partidos?: Array<{
    partidoId?: Ref<Partido>;
    delta?: number;
    outcome?: Outcome;
    }>;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ReporteOrganizacion {
  organizacion: Ref<Organizacion>;
  usuario: string;
  motivo: ReporteOrganizacionMotivo;
  createdAt: string;
  _id: string;
}

export interface ReproduccionesTv {
  item: string;
  total: number;
  _id: string;
}

export interface ResultadoTest {
  equipo: Ref<Equipo>;
  jugador: Ref<Jugador>;
  tipoTest: Ref<TipoTest>;
  fecha: string;
  valor: number;
  entrenamiento: Ref<Entrenamiento> | null;
  notas: string;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Sede {
  nombre: string;
  direccion: string;
  coordenadas?: {
    lat?: number;
    lng?: number;
  };
  canchas?: Array<string>;
  organizacion: Ref<Organizacion> | null;
  equipo: Ref<Equipo> | null;
  compartidaCon: Array<{
    tipo: 'equipo' | 'organizacion';
    equipo: Ref<Equipo> | null;
    organizacion: Ref<Organizacion> | null;
    usos?: Array<Usos>;
    }>;
  creadoPor: string;
  administradores?: Array<string>;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SetPartido {
  partido: Ref<Partido>;
  numeroSet: number;
  ganadorSet: SetPartidoGanadorSet;
  estadoSet: SetPartidoEstadoSet;
  timerSetValue: number;
  timerSetRunning: boolean;
  timerSetLastUpdate: string;
  timerSuddenDeathValue: number;
  timerSuddenDeathRunning: boolean;
  suddenDeathMode: boolean;
  iniciadoEn: string | null;
  finalizadoEn: string | null;
  duracionReal: number | null;
  duracionSetTimer: number | null;
  duracionSuddenDeath: number | null;
  tiempo: {
    desde: number;
    hasta: number;
    origen: 'manual' | 'cv' | 'en_vivo';
    confirmado: boolean;
    horaDesde?: string;
    horaHasta?: string;
    } | null;
  alineacion: Array<{
    jugador: Ref<Jugador>;
    equipo: Ref<Equipo>;
    }>;
  meta?: unknown;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SolicitudEdicion {
  tipo: SolicitudEdicionTipo;
  entidad?: string;
  datosPropuestos: unknown;
  estado: SolicitudEdicionEstado;
  aceptadoPor?: Array<string>;
  requiereDobleConfirmacion: boolean;
  motivoRechazo?: string;
  fechaAceptacion?: string;
  fechaRechazo?: string;
  creadoPor: string;
  aprobadoPor?: string;
  aprobacionParcial: unknown | null;
  escaladaEn: string | null;
  escaladaPor: SolicitudEdicionEscaladaPor | null;
  respuestaDuenio: string | null;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Temporada {
  competencia: Ref<Competencia>;
  edicion: Ref<Edicion> | null;
  nombre: string;
  descripcion?: string;
  fechaInicio?: string;
  fechaFin?: string;
  estado: TemporadaEstado;
  ganador: Ref<Equipo> | null;
  creadoPor: string;
  administradores?: Array<string>;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface TipoTest {
  equipo: Ref<Equipo>;
  nombre: string;
  unidad: string;
  mejorEs: TipoTestMejorEs;
  decimales: number;
  descripcion: string;
  activo: boolean;
  creadoPor: string;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface TokenUsuario {
  usuario: string;
  tipo: TokenUsuarioTipo;
  tokenHash: string;
  expiresAt: string;
  usedAt: string | null;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface UsoDiario {
  usuario: string;
  app: UsoDiarioApp;
  dia: string;
  ultimoAcceso: string;
  _id: string;
}

export interface Usuario {
  _id: string;
  email: string;
  nombre: string;
  rol: UsuarioRol;
  passwordHash?: string;
  provider: UsuarioProvider;
  firebaseUid?: string;
  emailVerificado: boolean;
  emailVerificadoEn: string | null;
}

export interface Video {
  youtubeId: string;
  titulo: string;
  etiqueta: string;
  duracion: number | null;
  inicio: number;
  tramos: Array<{
    cam: Array<number>;
    d: number;
    }>;
  partido: Ref<Partido> | null;
  orden: number;
  parte: number | null;
  competencia: Ref<Competencia> | null;
  organizacion: Ref<Organizacion> | null;
  canalYoutube: string | null;
  canalOrg: Ref<CanalTv> | null;
  enTv: boolean;
  creadoPor: string | null;
  _id: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface VistaTv {
  item: string;
  persona: string;
  dia: string;
  createdAt: string;
  _id: string;
}
