# Experiencia de espectador en vivo — tres vistas

| Vista | Fuente de datos | Verificado |
|---|---|---|
| TV en cancha | `overtime/src/routes/tv.js` (`GET /api/tv/vivo`) y `Overtime-Public/src/features/tv/pages/TvPage.tsx` (ruta `/tv`) | Existe. Se actualiza por polling (`refetchInterval: 120_000`, TvPage.tsx:153). No usa `room:match_changed` |
| Overlay para transmisión | `roomRegistry` en `overtime/server.js`: emite `room:match_changed` (línea 413). Consumidores: `Overtime-Partido/src/features/overlay/OverlayPage.tsx:40` y `Overtime-Partido/src/features/broadcast/BroadcastPage.tsx:79` | Verificado |
| Página en vivo en Overtime-Public | `Overtime-Public/src/features/tv/pages/TvPage.tsx` (ruta `/tv`, enlazada en la barra de navegación) | Existe. Sin socket: consulta con TanStack Query. Página de partido individual en vivo: no verificada |

Otras piezas: `overtime/src/services/socketRegistry.js`, `overtime/src/services/relojEnVivoService.js`, `overtime/src/services/vivoYoutubeService.js`.

## Pendiente
- `room:match_changed` no aparece en `overtime/src/routes/tv.js` ni en `overtime/src/services/vivoYoutubeService.js`. Cómo se actualiza el vivo de YouTube: no verificado.
- Página de partido individual en vivo en Overtime-Public: no verificada (la TV `/tv` sí existe).
- Tamaño de texto de la TV: revisar con informe 47.
- Decisiones humanas: ¿el estado del partido vivo se persiste? ¿Se muestra el marcador antes de confirmar el resultado?
