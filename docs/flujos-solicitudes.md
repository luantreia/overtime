# Flujos de solicitudes multi-rol

Generado desde `src/config/solicitudesMeta.js` (29 tipos). Quién inicia: el rol que crea la `SolicitudEdicion` (ver `src/routes`). Quién aprueba: `rolesAprobadores`, resueltos en runtime por `src/services/obtenerAdminsParaSolicitud.js`.

| Tipo | Aprueban | Doble confirmación | Nota |
|---|---|---|---|
| `jugador-equipo-editar` | adminEquipo, adminJugador | no |  |
| `jugador-equipo-crear` | adminEquipo, adminJugador | no |  |
| `jugador-equipo-eliminar` | adminEquipo, adminJugador | sí |  |
| `contratoEquipoCompetencia` | adminEquipo, adminCompetencia | no | **sin aplicación** (no se puede crear ni aprobar) |
| `participacion-temporada-crear` | adminEquipo, adminCompetencia | no |  |
| `participacion-temporada-actualizar` | adminEquipo, adminCompetencia | no | **sin aplicación** (no se puede crear ni aprobar) |
| `participacion-temporada-eliminar` | adminEquipo, adminCompetencia | sí |  |
| `jugador-temporada-crear` | adminEquipo, adminCompetencia | no |  |
| `jugador-temporada-actualizar` | adminEquipo, adminCompetencia | no | **sin aplicación** (no se puede crear ni aprobar) |
| `jugador-temporada-eliminar` | adminEquipo, adminCompetencia | sí |  |
| `resultadoPartido` | adminCompetencia, adminEquipo | no | **sin aplicación** (no se puede crear ni aprobar) |
| `editarPartidoCompetencia` | adminCompetencia, adminEquipo | no |  |
| `editarPartidoVideo` | adminCompetencia, adminEquipo | no |  |
| `resultadoSet` | adminCompetencia, adminEquipo | no |  |
| `estadisticasJugadorSet` | adminCompetencia, adminEquipo | no |  |
| `estadisticasJugadorPartido` | adminCompetencia, adminEquipo | no |  |
| `estadisticasEquipoPartido` | adminCompetencia, adminEquipo | no |  |
| `estadisticasEquipoSet` | adminCompetencia, adminEquipo | no | **sin aplicación** (no se puede crear ni aprobar) |
| `estadisticas-set-propuesta` | adminCompetencia, adminPartido | no |  |
| `estadisticas-partido-propuesta` | adminCompetencia, adminPartido | no |  |
| `estadisticasJugadorSet-lote` | adminCompetencia, adminEquipo | no |  |
| `planilla-equipo-oficializacion` | adminCompetencia, adminPartido | no |  |
| `usuario-crear-jugador` | adminSistema | no |  |
| `usuario-crear-equipo` | adminSistema | no |  |
| `usuario-crear-organizacion` | adminSistema | no |  |
| `usuario-solicitar-admin-jugador` | adminJugador | no |  |
| `usuario-solicitar-admin-equipo` | adminEquipo | no |  |
| `usuario-solicitar-admin-organizacion` | adminOrganizacion | no |  |
| `jugador-claim` | adminSistema, adminJugador | no |  |

Excepción documentada: Overtime-Admin escribe `JugadorEquipo` directo (ver CLAUDE.md, subsistema 1).
