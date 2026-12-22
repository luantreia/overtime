# Pipeline de un torneo: de punta a punta

Estado: **mapeo verificado contra el código de `main` (2026-12-21).** Estados: **existe** (flujo completo), **parcial** (existe pero le falta algo verificable), **falta** (no hay código).

Rutas: `overtime/src/routes/...`. Roles según CLAUDE.md: Super Admin (Admin), Organización (Organizaciones), DT/Capitán (dodgeballmanager), Jugador (Manager), público (Public, sin login).

| # | Etapa | Quién (rol) | Pantalla / endpoint actual | Estado | Notas verificadas |
|---|---|---|---|---|---|
| 1 | Crear organización | Super Admin / usuario | `routes/organizaciones.js` | existe | Alta de organización con miembros (`routes/Organizaciones/miembrosOrganizacion.js`). |
| 2 | Crear competencia | Organización | `POST /api/competencias` — `routes/Competencias/competencias.js:265` | existe | Nace con `estado: 'en_creacion'` (`models/Competencia/Competencia.js:44`). |
| 3 | Editar competencia | Organización | `PUT /api/competencias/:id` — `competencias.js:331` | existe | Edición genérica por body; no hay validación de transiciones de estado. |
| 4 | Administradores de la competencia | Organización | `/api/competencias/:id/administradores` — `competencias.js:368, 420, 499` | existe | Permisos por competencia (`permisoCompetencia`). |
| 5 | Crear temporada | Organización | `POST /api/temporadas` — `routes/Competencias/temporadas.js:130` | existe | Temporada tiene `en_creacion / en_curso / finalizada` (`models/Competencia/Temporada.js:21`). |
| 6 | Dar de alta sedes y canchas | Organización | `POST /api/sedes` — `routes/Sede/sede.js:125` | existe | La cancha se valida contra la sede (`models/Partido/Partido.js:240-244`). |
| 7 | Crear fases | Organización | `POST /api/fases` — `routes/Competencias/fases.js:447` | existe | Tipos: `grupo, liga, playoff, promocion, otro` (`models/Competencia/Fase.js:10`). |
| 8 | Reglamento de la fase (vueltas, desempate, clasificados) | Organización | Campos en `Fase` (`Fase.js:43-73`) | parcial | Desempate y destinos existen; `playoff.idaYVuelta` y `tercerPuesto` no los usa ningún generador. Ver `reglamento-configurable.md`. |
| 9 | Inscripción de equipos (solicitud y aceptación) | Organización / DT | `routes/Equipos/equiposCompetencia.js` — `PUT` en `:282` (aceptar/rechazar/cancelar) | existe | Maneja solicitudes y contratos equipo-competencia. Sin flujo público de inscripción abierta verificado. |
| 10 | Participación de equipos en fase/temporada | Sistema | `routes/Equipos/participacionFase.js`, `participacionTemporada.js` | existe | Sincronización de faltantes en `utils/sincronizarParticipacionesFaseFaltantes.js`. |
| 11 | Alta de jugadores y contratos | DT (dodgeballmanager) / Organización | `routes/Jugadores/jugadorEquipo.js`, `jugadorCompetencia.js`, `jugadorFase.js` | existe | Cualquiera crea su Jugador; si ya existe, reclamar o pedir merge (memoria del proyecto). |
| 12 | Publicar la competencia (`en_creacion` → `programada`) | Organización | `PUT /api/competencias/:id` | parcial | El estado se cambia por el mismo endpoint genérico; no hay transición dedicada ni validación. |
| 13 | Generar fixture de la fase | Organización | `POST /api/fases/:id/generar-fixture` — `fases.js:100` | existe | Lock anti doble clic (`fases.js:97-155`). Despacha según tipo: `utils/generadorFixturePorTipo.js:18`. |
| 14 | Calendario: fechas, jornada y cancha por partido | Organización | `PUT /api/partidos/:id` — `routes/partidos.js:879`, `:1013` | parcial | `jornada` es texto libre (`Partido.js:18`); `fechaConfirmada` existe (`Partido.js:52`); no hay vista de calendario por jornada verificada. |
| 15 | Asignar árbitros / mesa / video a partido | Organización | `routes/Partido/asignacionesPartido.js:139` (`POST /`), `:196` (`PUT`) | existe | Roles por partido, `/mias` para ver las propias (`:78`). |
| 16 | Plantillas para el partido (jugadores elegibles) | DT | `GET /api/partidos/:id/jugadores-elegibles` — `partidos.js:1209` | existe | Permisos por partido en `GET /:id/mis-permisos` (`partidos.js:1265`). |
| 17 | Planilla del equipo (convocatoria, titulares) | DT | `routes/Equipos/planillaEquipo.js:103` (`POST`) | existe | Planilla cerrable (`planillaEquipoService`). |
| 18 | Partido en vivo (sets, eventos, reloj) | Overtime-Partido (video analista / árbitro) | `routes/setPartido.js:162`, `routes/eventosSet.js`, `services/TimerManager.js` | existe | El timer y las cámaras viven en memoria, se pierden al reiniciar (CLAUDE.md). |
| 19 | Overlay y TV en cancha | Organización / Partido | `server.js:413` (`room:match_changed`), `routes/tv.js`, Overtime-Public `/tv` | existe | `room:match_changed` se consume en Overtime-Partido (`BroadcastPage.tsx:79`, `OverlayPage.tsx:40`). La TV hace polling cada 2 min. |
| 20 | Cargar resultado del partido (modo ranked) | Organización / árbitro | `POST /api/ranked/match` — `routes/ranked.js:241`; `POST /match/:id/finalize` — `ranked.js:473` | existe | Finalizar aplica rating. |
| 21 | Revertir resultado | Organización | `POST /api/ranked/match/:id/revert` — `ranked.js:1447` | existe (en rama) | Ventana de 5 minutos (`impl/revert-ventana-5min`, pendiente de integrar). Borrar partido ≠ revertir. |
| 22 | Planilla estadística del partido | Equipo / Organización | `routes/Equipos/estadisticasEquipoPartido.js`, `routes/Jugadores/estadisticasJugadorPartido.js` | existe | Estadísticas por set y manuales (`estadisticasJugadorSet.js`, `...PartidoManual.js`). |
| 23 | Finalizar partido (estado `finalizado`) | Sistema | `partidos.js:973` y `ranked.js:473` | existe | Dos caminos: el de partido normal y el ranked. |
| 24 | Tabla de posiciones | Público / Organización | `GET /api/fases/:id/tabla` — `fases.js:337`; `services/StandingsService.js` | existe | Criterios de desempate desde `Fase.js:43`. |
| 25 | Ratings y historial | Sistema / público | `services/ratingService.js`, `routes/ranked.js` | parcial | Historial de rating: pendiente de explicación (DECISIONES.md). Índice de `ratingDeltas.player` pendiente (BACKLOG, origen 30). |
| 26 | Anomalías antes de cerrar | Organización | `utils/reglasAnomalias.js` | parcial | Regla de contratos duplicados no incluida (BACKLOG, origen 33). Umbral: pendiente de explicar al dueño. |
| 27 | Cierre de fase (finalizar y promover equipos) | Organización | `POST /api/fases/:id/finalizar` — `fases.js:571` | existe | Marca la fase `finalizada` (`services/StandingsService.js:275`) y promueve equipos. |
| 28 | Cierre de competencia (`finalizada`) | Organización | — | falta | Ningún endpoint ni servicio asigna `Competencia.estado = 'finalizada'`; solo el enum (`Competencia.js:43`). |
| 29 | Cierre de temporada | Organización | `PUT /api/temporadas/:id` — `temporadas.js:236` | parcial | Estado editable por el endpoint genérico; sin regla de cierre verificada. |
| 30 | Estadísticas y rankings públicos | Público | `routes/estadisticas.js`, `routes/dashboard.js` | existe | Sin login. |
| 31 | Notificaciones a jugadores y DT | Sistema | `routes/notificaciones.js`, `models/Notificacion.js` | parcial | TTL de 90 días (`Notificacion.js:44`). Envío por correo: no verificado en main (pendiente mailer, tarea del dueño). |
| 32 | Feedback del público | Público | `routes/feedback.js` | existe | No exige login (decisión de la Ronda 2). |
| 33 | Auditoría de cambios | Sistema | `services/auditoriaService.js`, `models/Auditoria.js` | existe | Sin TTL ni política de retención (BACKLOG, origen 81). |
| 34 | Videos del torneo | Organización | `routes/videos.js`, `routes/canalesYoutube.js` | existe | Canales de YouTube y TV. |
| 35 | Exportar / archivar temporada | Organización | — | falta | No verificado ningún endpoint de exportación. |

## Lectura rápida

- **Lo que falta para cerrar un torneo de punta a punta:** cierre de competencia (etapa 28), publicación con validación (12), calendario por jornada y cancha (14), `idaYVuelta` y `tercerPuesto` (8).
- **Lo más sólido:** creación → fixture → partido en vivo → tabla → cierre de fase.
- Ver herramientas y comparación en `docs/planes/herramientas-creadores-torneos.md`.
