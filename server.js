import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import { esOrigenPermitido } from './src/config/origenesPermitidos.js';
import dotenv from 'dotenv';
import { sanitizarQuery } from './src/middleware/sanitizarQuery.js';
import { emailTexto } from './src/middleware/emailTexto.js';
import { documentacionHabilitada } from './src/config/documentacionApi.js';
import bodyParser from 'body-parser';
import swaggerUi from 'swagger-ui-express';
import swaggerJSDoc from 'swagger-jsdoc';
import path from 'path';
import { fileURLToPath } from 'url';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import logger from './src/utils/logger.js';
import { errorHandler } from './src/middleware/errorHandler.js';
import { requestLogger } from './src/middleware/requestLogger.js';
import { createServer } from 'http';
import { Server } from 'socket.io';
import CameraManager from './src/services/CameraManager.js';
import { roomRegistry, ultimoMarcador, limpiarRegistros } from './src/services/roomRegistry.js';
import Partido from './src/models/Partido/Partido.js';
import SetPartido from './src/models/Partido/SetPartido.js';
import { computeRemainingFromDoc, computeSuddenDeathFromDoc } from './src/utils/timerUtils.js';

// ES Modules fix for __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Swagger configuration
const swaggerOptions = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'Overtime API',
      version: '1.0.0',
      description: 'Documentation for Overtime API',
      contact: {
        name: 'API Support',
        email: 'support@overtime.com',
      },
    },
    servers: [
      {
        url: 'https://overtime-ddyl.onrender.com/api',
        description: 'Production server',
      },
      {
        url: process.env.API_BASE_URL || 'http://localhost:5000',
        description: 'Development server',
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
    },
    security: [
      {
        bearerAuth: [],
      },
    ],
  },
  apis: [
    path.join(__dirname, 'src/routes/**/*.js'),
    path.join(__dirname, 'src/models/**/*.js'),
    path.join(__dirname, 'swagger/schemas/**/*.yaml'),
  ],
};

let swaggerSpec;
try {
  swaggerSpec = swaggerJSDoc(swaggerOptions);
} catch (err) {
  console.error('[Swagger] Failed to generate spec from JSDoc/YAML. Continuing without full docs.', err?.message || err);
  swaggerSpec = {
    openapi: '3.0.0',
    info: {
      title: 'Overtime API',
      version: '1.0.0',
      description: 'Swagger generation failed. Docs are disabled for now.'
    },
    servers: [
      { url: process.env.API_BASE_URL || 'http://localhost:5000', description: 'Development server' }
    ],
    paths: {}
  };
}
import usuariosRoutes from './src/routes/usuarios.js';
import authRoutes from './src/routes/auth.js';
import sesionRoutes from './src/routes/sesion.js';

import equiposRoutes from './src/routes/Equipos/equipos.js';
import equiposCompetenciaRoutes from './src/routes/Equipos/equiposCompetencia.js';
import participacionTemporadaRoutes from './src/routes/Equipos/participacionTemporada.js';
import participacionFaseRoutes from './src/routes/Equipos/participacionFase.js';
import equipoPartidoRoutes from './src/routes/Equipos/equipoPartido.js';
import planillaEquipoRoutes from './src/routes/Equipos/planillaEquipo.js';
import planillaJugadorRoutes from './src/routes/Jugadores/planillaJugador.js';
import entrenamientoRoutes from './src/routes/Equipos/entrenamientos.js';
import seguimientoRoutes from './src/routes/Equipos/seguimiento.js';
import convocatoriaRoutes from './src/routes/Equipos/convocatorias.js';
import estrategiaRoutes from './src/routes/Equipos/estrategia.js';
import notificacionesRoutes from './src/routes/notificaciones.js';
import { setIo, roomUsuario } from './src/services/socketRegistry.js';
import testRoutes from './src/routes/Equipos/tests.js';

import jugadoresRoutes from './src/routes/Jugadores/jugadores.js';
import jugadorEquipoRoutes from './src/routes/Jugadores/jugadorEquipo.js';  
import jugadorCompetenciaRoutes from './src/routes/Jugadores/jugadorCompetencia.js';
import jugadorTemporadaRoutes from './src/routes/Jugadores/jugadorTemporada.js';
import jugadorFaseRoutes from './src/routes/Jugadores/jugadorFase.js';
import jugadorPartidoRoutes from './src/routes/Jugadores/jugadorPartido.js';

import partidosRoutes from './src/routes/partidos.js';
import tvRoutes from './src/routes/tv.js';
import tvOrganizacionRoutes from './src/routes/tvOrganizacion.js';
import tvInteraccionRoutes from './src/routes/tvInteraccion.js';
import chatRoutes from './src/routes/chat.js';
import videosRoutes from './src/routes/videos.js';
import canalesYoutubeRoutes from './src/routes/canalesYoutube.js';
import { migrarTodoAlCatalogo, migrarPartesPorEtiqueta } from './src/services/videoCatalogoService.js';
import eventosSetRoutes from './src/routes/eventosSet.js';
import setPartidoRoutes from './src/routes/setPartido.js';
import estadisticasRoutes from './src/routes/estadisticas.js';
import estadisticasJugadorPartidoRoutes from './src/routes/Jugadores/estadisticasJugadorPartido.js';
import estadisticasJugadorSetRoutes from './src/routes/Jugadores/estadisticasJugadorSet.js';
import estadisticasJugadorPartidoManualRoutes from './src/routes/Jugadores/estadisticasJugadorPartidoManual.js';
import estadisticasEquipoPartidoRoutes from './src/routes/Equipos/estadisticasEquipoPartido.js';

import organizacionesRoutes from './src/routes/organizaciones.js';
import miembrosOrganizacionRoutes from './src/routes/Organizaciones/miembrosOrganizacion.js';
import jornadasRoutes from './src/routes/Actividad/jornadas.js';
import arbitrosRoutes from './src/routes/Partido/arbitros.js';
import asignacionesPartidoRoutes from './src/routes/Partido/asignacionesPartido.js';
import gestionEquiposRoutes from './src/routes/Organizaciones/gestionEquipos.js';
import afiliacionesRoutes from './src/routes/Organizaciones/afiliaciones.js';
import confirmacionesResultadoRoutes from './src/routes/Partido/confirmacionesResultado.js';
import invitacionesStaffRoutes from './src/routes/invitacionesStaff.js';
import competenciasRoutes from './src/routes/Competencias/competencias.js';
import anfitrionasRoutes from './src/routes/Competencias/anfitrionas.js';
import certamenesRoutes from './src/routes/Competencias/certamenes.js';
import fasesRoutes from "./src/routes/Competencias/fases.js";
import temporadasRoutes from './src/routes/Competencias/temporadas.js';
import solicitudesEdicionRoutes from './src/routes/solicitudEdicion.js';
import propuestasIngestaRoutes from './src/routes/propuestasIngesta.js';
import rankedRouter from './src/routes/ranked.js';
import dashboardRoutes from './src/routes/dashboard.js';
import plazaRoutes from './src/routes/Plaza/plaza.js';
import feedbackRoutes from './src/routes/feedback.js';
import pedidosJugarRoutes from './src/routes/pedidosJugar.js';
import { estadoSalud } from './src/services/saludService.js';
import sedeRoutes from './src/routes/Sede/sede.js';
import actividadRoutes from './src/routes/Actividad/actividad.js';
import actividadRecurrenteRoutes from './src/routes/Actividad/actividadRecurrente.js';


dotenv.config(); // inicializar dotenv

const app = express();
// Trust proxy (Render/NGINX) so rate-limit can read X-Forwarded-For safely
app.set('trust proxy', 1);

// Security Middleware
app.use(helmet());

// Rate Limiter
const limiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 2000, // Limit each IP to 1000 requests per windowMs
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many requests from this IP, please try again after 15 minutes',
});

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    skipSuccessfulRequests: true,
    message: 'Too many failed login attempts, please try again later',
});

app.use('/api/', limiter);

// Conectar a la base de datos de MongoDB usando Mongoose
mongoose.connect(process.env.MONGO_URI, {
  dbName: "test"
})
  .then(() => {
    console.log('Conexión a MongoDB exitosa!');
  })
  .catch((error) => {
    console.error('Error al conectar a MongoDB:', error);
  });

// Ensure MatchPlayer index matches triple-scope uniqueness
// Videos viejos embebidos en Partido → catálogo (models/Video/Video.js). Idempotente.
mongoose.connection.once('open', () => {
  escalarSinRespuesta();
  migrarTodoAlCatalogo()
    .then((r) => { if (r.partidos) console.log(`[DB] Catálogo de videos: migrados ${r.videos} videos de ${r.partidos} partidos`); })
    .catch((err) => console.error('[DB] Migración al catálogo de videos falló:', err?.message || err));
});

mongoose.connection.once('open', async () => {
  try {
    const collection = mongoose.connection.collection('matchplayers');
    const indexes = await collection.indexes();
    const hasOld = indexes.some(i => i.name === 'partidoId_1_playerId_1_temporadaId_1');
    if (hasOld) {
      await collection.dropIndex('partidoId_1_playerId_1_temporadaId_1');
      console.log('[DB] Dropped old MatchPlayer index partidoId_1_playerId_1_temporadaId_1');
    }
    const hasNew = indexes.some(i => i.name === 'partidoId_1_playerId_1_temporadaId_1_competenciaId_1');
    if (!hasNew) {
      await collection.createIndex(
        { partidoId: 1, playerId: 1, temporadaId: 1, competenciaId: 1 },
        { unique: true }
      );
      console.log('[DB] Created MatchPlayer index partidoId_1_playerId_1_temporadaId_1_competenciaId_1');
    }
  } catch (err) {
    console.error('[DB] MatchPlayer index migration failed:', err?.message || err);
  }
});

// PlanillaEquipo: el único { partido, equipo } se reemplaza por índices únicos parciales
// por tipoDuenio (ver models/Equipo/PlanillaEquipo.js). Primero se marca tipoDuenio en las
// planillas viejas (el default de Mongoose no aplica a lo ya guardado, y sin el campo el
// filtro parcial no las cubriría), después se dropea el índice viejo y se crean los nuevos.
mongoose.connection.once('open', async () => {
  try {
    const collection = mongoose.connection.collection('planillaequipos');
    const { modifiedCount } = await collection.updateMany(
      { tipoDuenio: { $exists: false } },
      { $set: { tipoDuenio: 'equipo' } },
    );
    if (modifiedCount) console.log(`[DB] PlanillaEquipo: ${modifiedCount} planillas marcadas tipoDuenio='equipo'`);
    // En una base nueva la colección todavía no existe y indexes() tira "ns does not exist".
    const indexes = await collection.indexes().catch(() => []);
    if (indexes.some((i) => i.name === 'partido_1_equipo_1')) {
      await collection.dropIndex('partido_1_equipo_1');
      console.log('[DB] Dropped old PlanillaEquipo index partido_1_equipo_1');
    }
    await mongoose.model('PlanillaEquipo').createIndexes();
  } catch (err) {
    console.error('[DB] PlanillaEquipo index migration failed:', err?.message || err);
  }
});

// Videos vinculados como "Parte N" sólo con la etiqueta → partes encadenadas (ver Video.parte).
mongoose.connection.once('open', async () => {
  try {
    const n = await migrarPartesPorEtiqueta();
    if (n) console.log(`[DB] Video: ${n} partes marcadas desde su etiqueta`);
  } catch (err) {
    console.error('[DB] Migración de partes de video falló:', err?.message || err);
  }
});

// Middleware
// Configurar CORS para aceptar solicitudes desde cualquier origen

app.use(cors({
  origin: function(origin, callback) {
    // Sin origen (Postman, backend a backend) o en la allowlist (incluye cualquier localhost).
    if (!origin || esOrigenPermitido(origin)) return callback(null, true);
    callback(new Error('No permitido por CORS'));
  },
  methods: 'GET,POST,PUT,PATCH,DELETE',
  allowedHeaders: 'Content-Type,Authorization',  // Encabezados permitidos
  // Sin esto el navegador oculta X-Request-Id en respuestas cross-origin (Vercel → Render).
  exposedHeaders: ['X-Request-Id'],
  // Para la cookie de la sesión compartida (/api/sesion). El origen nunca es '*': sale de la allowlist.
  credentials: true,
}));

app.use(express.json());
app.use(sanitizarQuery);
app.use(emailTexto);

// Request logging middleware
app.use(requestLogger);

// Serve Swagger UI
if (documentacionHabilitada()) {
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
    explorer: true,
    customCss: '.swagger-ui .topbar { display: none }',
    customSiteTitle: 'Overtime API Documentation',
    customfavIcon: '/favicon.ico',
  }));

  // Add route to serve the raw JSON spec
  app.get('/api-docs.json', (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.send(swaggerSpec);
  });
}

// Rutas
app.use('/api/auth', loginLimiter, authRoutes);
app.use('/api/sesion', sesionRoutes);
app.use('/api/usuarios', usuariosRoutes);

app.use('/api/equipos', equiposRoutes);
app.use('/api/equipos-competencia', equiposCompetenciaRoutes);
app.use('/api/participacion-temporada', participacionTemporadaRoutes);
app.use('/api/participacion-fase', participacionFaseRoutes);
app.use('/api/equipo-partido', equipoPartidoRoutes); // Asegúrate de que este modelo esté correctamente definido
app.use('/api/planillas-equipo', planillaEquipoRoutes);
app.use('/api/planillas-jugador', planillaJugadorRoutes);
app.use('/api/entrenamientos', entrenamientoRoutes);
app.use('/api/seguimiento', seguimientoRoutes);
app.use('/api/convocatorias', convocatoriaRoutes);
app.use('/api/estrategia', estrategiaRoutes);
app.use('/api/notificaciones', notificacionesRoutes);
app.use('/api/tests', testRoutes);

app.use('/api/jugadores', jugadoresRoutes);
app.use('/api/jugador-equipo', jugadorEquipoRoutes);
app.use('/api/jugador-competencia', jugadorCompetenciaRoutes);
app.use('/api/jugador-temporada', jugadorTemporadaRoutes);
app.use('/api/jugador-fase', jugadorFaseRoutes);
app.use('/api/jugador-partido', jugadorPartidoRoutes);

app.use('/api/partidos', partidosRoutes);
app.use('/api/tv/organizaciones/:organizacionId', tvOrganizacionRoutes);
app.use('/api/tv', tvRoutes);
app.use('/api/tv', tvInteraccionRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/videos', videosRoutes);
app.use('/api/youtube-canales', canalesYoutubeRoutes);
app.use('/api/eventos-set', eventosSetRoutes);
app.use('/api/set-partido', setPartidoRoutes);
app.use('/api/estadisticas', estadisticasRoutes);
app.use('/api/estadisticas/jugador-partido', estadisticasJugadorPartidoRoutes);
app.use('/api/estadisticas/jugador-partido-manual', estadisticasJugadorPartidoManualRoutes);
app.use('/api/estadisticas/jugador-set', estadisticasJugadorSetRoutes);
app.use('/api/estadisticas/equipo-partido', estadisticasEquipoPartidoRoutes);

// Las rutas de miembros van montadas ANTES que las de organización y en la ruta que documenta
// su propio Swagger: /api/organizaciones/:id/miembros. Estaban montadas solo bajo
// /api/organizaciones/miembros, lo que dejaba la URL real en .../miembros/:id/miembros y hacía
// que toda la pantalla de gestión de miembros (GestionMiembros.tsx) pegara contra un 404.
// El montaje viejo se conserva por si algún cliente quedó atado a él.
app.use('/api/organizaciones', miembrosOrganizacionRoutes);
app.use('/api/organizaciones', organizacionesRoutes);
app.use('/api/organizaciones/miembros', miembrosOrganizacionRoutes);
app.use('/api/afiliaciones', afiliacionesRoutes);
app.use('/api/gestion-equipos', gestionEquiposRoutes);
app.use('/api/asignaciones-partido', asignacionesPartidoRoutes);
app.use('/api/arbitros', arbitrosRoutes);
app.use('/api/jornadas', jornadasRoutes);
app.use('/api/confirmaciones-resultado', confirmacionesResultadoRoutes);
app.use('/api/invitaciones-staff', invitacionesStaffRoutes);
app.use('/api/competencias', competenciasRoutes);
app.use('/api/certamenes', certamenesRoutes);
app.use('/api/anfitrionas', anfitrionasRoutes);
app.use('/api/temporadas', temporadasRoutes);
app.use('/api/fases', fasesRoutes);
app.use('/api/solicitudes-edicion', solicitudesEdicionRoutes);
app.use('/api/propuestas-ingesta', propuestasIngestaRoutes);
app.use('/api/ranked', rankedRouter);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/plaza', plazaRoutes);
app.use('/api/feedback', feedbackRoutes);
app.use('/api/pedidos-jugar', pedidosJugarRoutes);
app.use('/api/sedes', sedeRoutes);
app.use('/api/actividades', actividadRoutes);
app.use('/api/actividades-recurrentes', actividadRecurrenteRoutes);


// Public configuration endpoint for clients (feature flags, model info)
app.get('/api/config', (req, res) => {
  const enableGpt5 = process.env.ENABLE_GPT5 === 'true' || process.env.ENABLE_GPT5 === undefined;
  const model = process.env.GPT_MODEL || 'gpt-5';
  res.status(200).json({ features: { enableGpt5 }, model });
});


app.get('/api/ping', (req, res) => {
  res.status(200).json({ status: 'ok', timestamp: Date.now() });
});

// Health check para monitor externo (informe 88): 200 si Mongo está conectado, 503 si no.
app.get('/api/health', (req, res) => {
  const { httpStatus, cuerpo } = estadoSalud(mongoose.connection.readyState, process.uptime());
  res.status(httpStatus).json(cuerpo);
});

// ── BROADCAST ROOM REGISTRY ──────────────────────────────────────────────
// In-memory map: roomId → { matchId: string|null, label: string }
// Allows the Organizaciones app to push a matchId to a named broadcast room
// so Overtime-Partido overlay/broadcast windows auto-switch without URL changes.
// Estado en src/services/roomRegistry.js. Último marcador por partido: score:update no se
// persiste, así que un overlay que entraba tarde quedaba en 0-0 (auditoría 2026-12-20, P2).

// Limpieza horaria: marcadores viejos, salas de broadcast vacías sin partido asignado y
// relojes parados que nadie mira. Antes los tres crecían sin límite.
setInterval(async () => {
  limpiarRegistros({
    salaTieneSockets: (roomId) => !!(io.sockets.adapter.rooms.get(`room:${roomId}`)?.size),
  });
  // Reclamos de jugadores que nadie respondió a tiempo: pasan a los admins de Overtime.
  await escalarSinRespuesta();
  // Horarios fijos de entrenamiento: siempre hay cuatro semanas a la vista.
  await generarSinFallar();
  try { await TimerManager.descargarInactivos(io); } catch (e) { logger.error(`descargarInactivos: ${e.message}`); }
}, 60 * 60 * 1000).unref();

// Quién puede controlar un partido en vivo (reloj, marcador, overlays, sala de broadcast).
// Misma regla que las rutas REST de partido: admin global, creador/admins del partido,
// gestores de la competencia o asignación vigente.
// `permisos`: alcanza con uno. Marcador y reloj, `match.sets`; cámaras, gráficos y sala, `match.broadcast`.
async function puedeControlarPartido(user, matchId, permisos) {
  if (!user?.uid || !matchId) return false;
  try {
    for (const permission of permisos) {
      if (await hasMatchPermission({ partidoId: String(matchId), usuarioId: user.uid, rolGlobal: user.rol, permission })) return true;
    }
    return false;
  } catch (err) {
    logger.error(`Error validando permiso de partido ${matchId}: ${err.message}`);
    return false;
  }
}

const MESA = ['match.sets'];
const TRANSMISION = ['match.broadcast'];
// La mesa manda al overlay los carteles de set y de tiempo fuera.
const GRAFICOS = ['match.broadcast', 'match.sets'];

const verificarTokenRooms = (req, res, next) => verificarTokenRest(req, res, () => cargarRolDesdeBDRest(req, res, next));

app.get('/api/rooms', (req, res) => {
  const rooms = [];
  for (const [roomId, data] of roomRegistry.entries()) {
    rooms.push({ roomId, ...data });
  }
  res.json(rooms);
});

app.get('/api/rooms/:roomId', (req, res) => {
  const data = roomRegistry.get(req.params.roomId);
  res.json({ roomId: req.params.roomId, matchId: data?.matchId || null, label: data?.label || req.params.roomId });
});

app.post('/api/rooms/:roomId/assign', express.json(), verificarTokenRooms, async (req, res) => {
  const { matchId: matchIdPedido } = req.body || {};
  if (matchIdPedido && !(await puedeControlarPartido(req.user, matchIdPedido, TRANSMISION))) {
    return res.status(403).json({ ok: false, error: 'No tenés permisos sobre este partido' });
  }
  const { roomId } = req.params;
  const { matchId, label } = req.body || {};
  const existing = roomRegistry.get(roomId) || {};
  const entry = { matchId: matchId || null, label: label || existing.label || roomId };
  roomRegistry.set(roomId, entry);
  // Notify all clients subscribed to this room
  if (io) io.to(`room:${roomId}`).emit('room:match_changed', { roomId, matchId: entry.matchId });
  res.json({ ok: true, roomId, matchId: entry.matchId });
});

// Definir puerto del servidor
const PORT = process.env.PORT || 5000;

// Error Handler (siempre al final)
app.use(errorHandler);

// Create logs directory if it doesn't exist
import fs from 'fs';
if (!fs.existsSync('logs')) {
  fs.mkdirSync('logs');
}

import TimerManager from './src/services/TimerManager.js';
import { registerPlanillaSockets } from './src/sockets/planillaSockets.js';
import { registerChatSockets } from './src/sockets/chatSockets.js';
import { registerPresenciaTvSockets } from './src/sockets/presenciaTvSockets.js';
import { verifyAccessToken } from './src/utils/jwt.js';
import Usuario from './src/models/Usuario.js';
import { hasMatchPermission } from './src/services/matchPermissionService.js';
import { generarSinFallar } from './src/services/horariosEntrenamientoService.js';
import { escalarSinRespuesta } from './src/services/reclamosJugadorService.js';
import verificarTokenRest from './src/middleware/authMiddleware.js';
import { cargarRolDesdeBD as cargarRolDesdeBDRest } from './src/middleware/cargarRolDesdeBD.js';

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: "*", // Allow all origins for now, configure for production
    methods: ["GET", "POST"]
  }
});

// Para que los servicios (avisos) emitan sin recibir `io` por parámetro.
setIo(io);

// Auth opcional en el handshake: los overlays, cámaras y viewers se conectan sin login,
// pero los comandos que modifican un partido exigen un usuario con permiso sobre él.
// El cliente manda el access token en `auth.token`; si falta o es inválido, el socket
// queda como anónimo (no se rechaza la conexión).
io.use(async (socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next();
  try {
    const decoded = verifyAccessToken(token);
    const usuario = await Usuario.findById(decoded.sub).select('rol').lean();
    if (usuario) socket.data.user = { uid: String(decoded.sub), rol: (usuario.rol || '').toLowerCase() || 'lector' };
  } catch (err) {
    socket.data.authError = 'token_invalido';
  }
  return next();
});

// Envuelve un handler de socket que modifica un partido: sólo corre si el socket
// tiene usuario con permiso sobre data.matchId. Cachea el resultado por partido.
function conPermisoDePartido(socket, permisos, handler) {
  return async (data = {}) => {
    const matchId = data?.matchId;
    if (!matchId) return;
    socket.data.permisos ??= new Map();
    const clave = `${matchId}:${permisos.join()}`;
    let ok = socket.data.permisos.get(clave);
    if (ok === undefined) {
      ok = await puedeControlarPartido(socket.data.user, matchId, permisos);
      socket.data.permisos.set(clave, ok);
    }
    if (!ok) {
      socket.emit('socket:unauthorized', {
        matchId,
        motivo: socket.data.user ? 'sin_permiso' : (socket.data.authError || 'sin_login'),
      });
      return;
    }
    return handler(data);
  };
}

// Initialize TimerManager
TimerManager.initialize(io);

// Initialize CameraManager
CameraManager.initialize(io);

// In-memory storage for throttling DB saves
const matchSaveThrottles = {};

io.on('connection', (socket) => {
  logger.info(`New client connected: ${socket.id}`);

  // Room privado de avisos (evento 'notificacion:nueva'). Sólo si el handshake trajo un token
  // válido: un socket anónimo (overlays, cámaras) no recibe avisos de nadie.
  if (socket.data.user?.uid) socket.join(roomUsuario(socket.data.user.uid));

  socket.on('disconnect', () => {
    logger.info(`Client disconnected: ${socket.id}`);
    // Handle camera/compositor disconnect
    CameraManager.handleDisconnect(socket.id);
  });

  // Example events
  // Room-based overlay routing
  socket.on('room:join', ({ roomId } = {}) => {
    if (!roomId) return;
    socket.join(`room:${roomId}`);
    if (!roomRegistry.has(roomId)) roomRegistry.set(roomId, { matchId: null, label: roomId });
    const current = roomRegistry.get(roomId);
    socket.emit('room:state', { roomId, matchId: current.matchId, label: current.label });
    logger.info(`Socket ${socket.id} joined room ${roomId} (matchId: ${current.matchId})`);
  });

  // Captura simultánea de "Mi planilla" y de la captura oficial por set — ver
  // src/sockets/planillaSockets.js para el detalle de cada evento.
  registerPlanillaSockets(socket);
  registerChatSockets(socket);
  registerPresenciaTvSockets(socket);

  socket.on('join_match', (matchId) => {
    socket.join(matchId);
    logger.info(`Socket ${socket.id} joined match ${matchId}`);
    // Send current state immediately
    TimerManager.ensureMatchLoaded(matchId).then(() => {
        TimerManager.emitState(matchId);
    }).catch(err => console.error('Error loading match on join:', err));
    const marcador = ultimoMarcador.get(matchId);
    if (marcador) socket.emit('score:updated', marcador.data);
  });

  // --- EVENTOS DE PARTIDO ---
  
  // Actualización del marcador (Scoreboard)
  socket.on('score:update', conPermisoDePartido(socket, MESA, (data) => {
    // data: { matchId, localScore, visitorScore, setScores, ... }
    ultimoMarcador.set(data.matchId, { data, ts: Date.now() });
    io.to(data.matchId).emit('score:updated', data);
  }));

  // Control de Overlays (Mostrar/Ocultar)
  socket.on('overlay:trigger', conPermisoDePartido(socket, GRAFICOS, (data) => {
    // data: { matchId, type: 'GOAL'|'LOWER'|'AD', action: 'SHOW'|'HIDE', payload: {...} }
    io.to(data.matchId).emit('overlay:triggered', data);
  }));


  // Configuración de Overlay
  socket.on('overlay:config', conPermisoDePartido(socket, GRAFICOS, (data) => {
    // data: { matchId, showSetTimer: boolean }
    io.to(data.matchId).emit('overlay:config', data);
  }));

  // --- TIMER COMMANDS (Server Authoritative) ---

  socket.on('timer:command', conPermisoDePartido(socket, MESA, async (data) => {
      // data: { matchId, action, payload }
      const { matchId, action, payload } = data;
      try {
          switch (action) {
              case 'START_MATCH':
                  await TimerManager.startMatch(matchId);
                  break;
              case 'PAUSE_MATCH':
                  await TimerManager.pauseMatch(matchId);
                  break;
              case 'SET_MATCH_TIME':
                  await TimerManager.setMatchTime(matchId, payload.seconds);
                  break;
              case 'CHANGE_PERIOD':
                  await TimerManager.changePeriod(matchId, payload.period);
                  break;
              case 'START_SET':
                  await TimerManager.startSet(matchId);
                  break;
              case 'PAUSE_SET':
                  await TimerManager.pauseSet(matchId);
                  break;
              case 'SET_SET_TIME':
                  await TimerManager.setSetTime(matchId, payload.seconds);
                  break;
              case 'SET_SUDDEN_DEATH_MODE':
                  await TimerManager.setSuddenDeathMode(matchId, payload.enabled);
                  break;
              case 'START_SUDDEN_DEATH':
                  await TimerManager.startSuddenDeath(matchId);
                  break;
              case 'STOP_SUDDEN_DEATH':
                  await TimerManager.stopSuddenDeath(matchId);
                  break;
              case 'PAUSE_ALL':
                  await TimerManager.pauseAll(matchId, payload || {});
                  break;
              case 'PAUSE_SET_ONLY':
                  await TimerManager.pauseSetOnly(matchId);
                  break;
              case 'RESET_ALL':
                  await TimerManager.resetAll(matchId);
                  break;
              default:
                  console.warn(`Unknown timer command: ${action}`);
          }
      } catch (err) {
          console.error(`Error processing timer command ${action}:`, err);
      }
  }));

  // Client asks server for authoritative sync
  socket.on('timer:request_sync', async (matchId) => {
    try {
      await TimerManager.ensureMatchLoaded(matchId);
      TimerManager.emitState(matchId);
    } catch (err) {
      console.error('[Socket] Error in timer:request_sync', err);
    }
  });

  // Legacy sync (optional, kept for compatibility if needed)
  socket.on('timer:sync', conPermisoDePartido(socket, MESA, (data) => {
    io.to(data.matchId).emit('timer:synced', data);
  }));

  // Eventos de OBS (Puente)
  socket.on('obs:command', conPermisoDePartido(socket, TRANSMISION, (data) => {
    // data: { matchId, command: 'SCENE_SWITCH', payload: 'Intro' }
    // Aquí podrías reenviar a un controlador OBS si estuviera conectado, 
    // o simplemente notificar a la interfaz de control.
    io.to(data.matchId).emit('obs:command_received', data);
  }));

  // ==================== CAMERA EVENTS (WebRTC Multi-Camera System) ====================

  // Camera source joins a match
  socket.on('camera:join', (data) => {
    // data: { matchId, slot, label }
    const { matchId, slot, label } = data;
    socket.join(matchId);
    logger.info(`Camera ${slot} joining match ${matchId}`);
    
    const result = CameraManager.registerCamera(socket.id, matchId, slot, label);
    socket.emit('camera:join_result', result);
  });

  // Camera source leaves
  socket.on('camera:leave', () => {
    CameraManager.unregisterCamera(socket.id);
  });

  // Camera status update (connecting, live, error)
  socket.on('camera:status', (data) => {
    // data: { status: 'connecting' | 'live' | 'error' }
    CameraManager.updateCameraStatus(socket.id, data.status);
  });

  // Camera quality change
  socket.on('camera:quality', (data) => {
    // data: { quality: 'low' | 'medium' | 'high' }
    CameraManager.updateCameraQuality(socket.id, data.quality);
  });

  // Compositor joins a match
  socket.on('camera:compositor_join', conPermisoDePartido(socket, TRANSMISION, (data) => {
    // data: { matchId }
    const { matchId } = data;
    socket.join(matchId);
    logger.info(`Compositor joining match ${matchId}`);
    
    const result = CameraManager.registerCompositor(socket.id, matchId);
    socket.emit('camera:compositor_join_result', result);
  }));


  // Program viewer join (overlay or other viewers request the composed program stream)
  socket.on('program:viewer_join', (data) => {
    // data: { matchId }
    logger.info(`program:viewer_join from ${socket.id} for match ${data.matchId}`);
    CameraManager.initProgramViewer(socket.id, data.matchId);
  });

  // Program offer from compositor -> relay to viewer
  socket.on('program:offer', (data) => {
    // data: { viewerSocketId, matchId, sdp }
    logger.info(`program:offer from ${socket.id} to viewer ${data.viewerSocketId} for match ${data.matchId}`);
    CameraManager.relayProgramOffer(socket.id, data.viewerSocketId, data.matchId, data.sdp);
  });

  // Program answer from viewer -> relay to compositor
  socket.on('program:answer', (data) => {
    // data: { compositorSocketId, matchId, sdp }
    logger.info(`program:answer from ${socket.id} to compositor ${data.compositorSocketId} for match ${data.matchId}`);
    CameraManager.relayProgramAnswer(socket.id, data.compositorSocketId, data.matchId, data.sdp);
  });

  // Program ICE candidate (either direction) - data: { targetSocketId, matchId, candidate }
  socket.on('program:ice', (data) => {
    logger.info(`program:ice from ${socket.id} to ${data.targetSocketId} for match ${data.matchId}`);
    CameraManager.relayProgramIce(socket.id, data.targetSocketId, data.matchId, data.candidate);
  });

  // Switch active camera
  socket.on('camera:switch', conPermisoDePartido(socket, TRANSMISION, (data) => {
    // data: { matchId, slot }
    const { matchId, slot } = data;
    logger.info(`Switching to camera ${slot} for match ${matchId}`);
    
    const result = CameraManager.switchActiveCamera(matchId, slot);
    if (!result.success) {
      socket.emit('camera:error', { message: result.error });
    }
  }));


  // Request current camera state
  socket.on('camera:request_state', (data) => {
    // data: { matchId }
    CameraManager.emitCameraState(data.matchId);
  });

  // WebRTC Signaling: Offer from camera to compositor
  socket.on('camera:offer', (data) => {
    // data: { matchId, slot, sdp }
    const { matchId, slot, sdp } = data;
    CameraManager.relayOffer(socket.id, matchId, slot, sdp);
  });

  // WebRTC Signaling: Answer from compositor to camera
  socket.on('camera:answer', (data) => {
    // data: { matchId, slot, sdp }
    const { matchId, slot, sdp } = data;
    CameraManager.relayAnswer(socket.id, matchId, slot, sdp);
  });

  // WebRTC Signaling: ICE candidate exchange
  socket.on('camera:ice', (data) => {
    // data: { matchId, slot, candidate }
    const { matchId, slot, candidate } = data;
    CameraManager.relayIceCandidate(socket.id, matchId, slot, candidate);
  });
});

// Make io accessible in routes if needed (e.g. via req.app.get('io'))
app.set('io', io);

httpServer.listen(PORT, '0.0.0.0', () => {
  logger.info(`Servidor corriendo en http://localhost:${PORT}`);
});
