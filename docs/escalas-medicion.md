# Escalas de medición de los datos de Overtime

Qué operaciones son válidas sobre cada campo (teoría de la medición). Regla: promediar solo campos de intervalo o razón; con nominal usar moda, con ordinal usar mediana o rangos.

| Campo | Ubicación | Escala | Operaciones válidas | Notas |
|---|---|---|---|---|
| `modalidad` | `src/models/Competencia/Competencia.js:15` (`Foam`, `Cloth`) | Nominal | Conteo, moda, igualdad | No promediar ni ordenar. |
| `categoria` | `src/models/Competencia/Competencia.js:22` (`Masculino`, `Femenino`, `Mixto`, `Libre`) | Nominal | Conteo, moda, igualdad | No promediar. |
| `estado` (Partido, Competencia) | `src/models/Partido/Partido.js:113`, `src/models/Competencia/Competencia.js:41` | Nominal | Conteo, igualdad | Valores válidos solo los del enum. |
| `criteriosDesempate` | `src/models/Competencia/Fase.js:43` | Ordinal | Orden de prioridad | El orden importa; no es distancia. Lo usa `src/services/StandingsService.js` en orden estricto. |
| `rating` (ELO) | `src/models/Jugador/PlayerRating.js`, `src/services/ratingService.js:11` | Intervalo (implícito) | Diferencias, promedio | Una diferencia de 400 implica probabilidad 10:1 solo por construcción del modelo; no es una medición absoluta de habilidad. |
| `sets` ganados, `puntos`, eliminaciones | Agregados en `src/utils/estadisticasAggregator.js` | Razón | Suma, promedio, tasa | Cero significa ausencia real. |
| `matchesPlayed`, `wins`, `losses`, `draws` | `src/models/Jugador/PlayerRating.js` | Razón | Suma, tasa | Promediar solo con su `n` visible (ver informe 22). |
| `karma` / `avgKarma` | `src/routes/Plaza/plaza.js:831-864` | Razón (sin unidad fija) | Promedio | Escala definida por el propio sistema; documentar antes de compararlo entre lobbies. |

## Hallazgos de revisión (sin cambios de comportamiento)

- No hay promedios sobre `modalidad`, `categoria` ni criterios de desempate.
- `src/routes/ranked.js:1399` define `avg` que devuelve la suma y no el promedio (`arr.length && arr.reduce(...)`). Es un error de implementación fuera del alcance de este informe: queda registrado en `informes-implementacion/BACKLOG.md` (fuera de este repo).
