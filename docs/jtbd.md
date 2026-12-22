# Jobs-to-be-done por rol — borrador

Estado: **borrador pendiente de validación** con usuarios reales (informe 44). No es la lista final.

Formato: "cuando [situación], quiero [acción], para [resultado]".

| Rol | Trabajo (JTBD) | App donde se resuelve | Código que lo sostiene | Resuelto hoy |
|---|---|---|---|---|
| Organizador | Cuando armo un torneo, quiero generar fixture y tabla sin planillas a mano | Overtime-Organizaciones | `src/utils/fixtureGenerator.js`, `src/services/StandingsService.js` | Sí (generación); parcial (carga de resultados) |
| DT / Capitán | Cuando tengo un entrenamiento, quiero convocar y saber quién confirmó | dodgeballmanager | `src/routes/Equipos/entrenamientos.js` (`PUT /:id/respuesta`) | Sí |
| Jugador | Cuando quiero jugar un rato, quiero encontrar un lobby | Overtime-Manager / Plaza | `src/routes/Plaza/plaza.js` (`GET /lobbies`) | Sí |
| Jugador | Cuando ya tengo ficha creada por otro, quiero reclamarla para ver mis partidos | Overtime-Manager | `Overtime-Manager/src/features/auth/pages/ClaimPage.tsx` | Parcial (requiere reclamo; sin flujo de merge verificado) |
| Hincha | Cuando quiero ver resultados y la tabla, quiero consultarlos sin login | Overtime-Public | `Overtime-Public/src/` (público, sin login) | Sí |
| Super Admin | Cuando hay que corregir datos globales, quiero editarlos directo | Overtime-Admin | `ModalGestionPlantilla.tsx` (escritura directa, excepción documentada en CLAUDE.md) | Sí |

## Preguntas abiertas (decisión humana)
1. ¿El trabajo principal del organizador es crear torneos rápido o gestionar ligas recurrentes?
2. ¿Plaza (pickup) es producto propio o embudo hacia ligas?

## Pendiente
- Columna "frecuencia esperada" (requiere datos de uso, informe 53).
- Validación con 3 usuarios por rol (informe 44).
