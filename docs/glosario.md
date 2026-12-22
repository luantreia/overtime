# Glosario de dominio

Nombre de código (archivo o modelo) y nombre visible. El nombre visible **no está decidido** para "Competencia" (ver pregunta abierta).

| Término | Nombre en código | Modelo / archivo | Nombre visible actual |
|---|---|---|---|
| Competencia | `Competencia` | `overtime/src/models/Competencia/Competencia.js` | "Competencia" |
| Temporada | `Temporada` | `overtime/src/models/Competencia/Temporada.js` | "Temporada" |
| Fase | `Fase` | `overtime/src/models/Competencia/Fase.js` | "Fase" |
| Grupo | (subdocumento/grupo de Fase) | `overtime/src/models/Competencia/Fase.js` | "Grupo" |
| Equipo | `Equipo` | `overtime/src/models/Equipo/Equipo.js` | "Equipo" |
| Plantilla | `JugadorEquipo` | `overtime/src/models/Jugador/JugadorEquipo.js` | "Plantilla" |
| Jugador | `Jugador` | `overtime/src/models/Jugador/Jugador.js` | "Jugador" |
| Partido | `Partido` | `overtime/src/models/Partido/Partido.js` | "Partido" |
| Solicitud | `SolicitudEdicion` | `overtime/src/models/SolicitudEdicion.js` | "Solicitud" |

## Pendiente
- Discrepancias de texto visible entre apps: sin relevar (requiere revisar `src/App.tsx` o `src/app/routes/` de cada app).
- Sitemap por app (`overtime/docs/sitemap-<app>.md`): no escrito.
- Pregunta abierta: ¿"Competencia" se muestra al usuario como "Torneo"? Decisión humana (ver informe 45, riesgos).
- Cambio de textos visibles en Overtime-Organizaciones (piloto): no hecho; depende de esa decisión.
