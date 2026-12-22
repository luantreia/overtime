# Growth loop — borrador

Loop propuesto: jugador ve su partido público → comparte el enlace → visita → se registra → usa la app → genera nuevo partido.

| Paso | Estado en código |
|---|---|
| Página pública | Overtime-Public, sin login (CLAUDE.md). Ruta exacta de partido: no verificada |
| Compartir | Existe en la TV: `Overtime-Public/src/features/tv/pages/TvPage.tsx:396` (`navigator.share`) y `Overtime-Public/src/shared/hooks/useShareImage.ts:34`. Falta en la página de partido |
| Invitación | `overtime/src/models/Jugador/InvitacionJugador.js` existe; enlace sin cuenta previa: no verificado |
| Origen del registro | No existe parámetro `?from=` |
| Medición | No existe |

## Pendiente
- Botón "Compartir" en la página de partido de Overtime-Public: no implementado. El de la TV ya existe.
- Parámetro de origen y lectura en `dodgeballmanager/src/features/auth/pages/RegistroPage.tsx`: pendiente.
- Decisión humana: ¿los partidos públicos se pueden compartir sin permiso de los jugadores? (ver informes 81 y 84). ¿Qué pasa con el enlace si el partido se borra o edita?
