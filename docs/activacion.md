# Activación — propuesta

Estado: **propuesta pendiente de decisión** (ver preguntas). Ningún evento está implementado.

| Rol | Evento de activación propuesto |
|---|---|
| DT | Convocó su primer entrenamiento |
| Jugador | Reclamó su ficha y respondió una convocatoria |
| Organizador | Publicó una competencia con fixture |

## Código existente relacionado
- Onboarding: `dodgeballmanager/src/features/onboarding/pages/OnboardingPage.tsx`, `dodgeballmanager/src/features/auth/pages/RegistroPage.tsx`
- Reclamo de ficha: `Overtime-Manager/src/features/auth/pages/ClaimPage.tsx`, `Overtime-Public/src/features/auth/pages/ClaimRedirect.tsx`
- Verificación de email: `overtime/src/models/Usuario.js` (`emailVerificado`, `emailVerificadoEn`)
- Estado vacío sin equipo: `dodgeballmanager/src/app/routes/RequireEquipo.tsx`, `dodgeballmanager/src/shared/components/EstadoVacio/EstadoVacio.tsx`
- No existe registro de eventos de activación ni analítica en `overtime/src`.

## Preguntas abiertas (decisión humana)
1. ¿El reclamo de ficha es obligatorio antes de usar la app o opcional?
2. ¿Dónde se registran los eventos: colección nueva (ver informes 96 y 53)?
3. ¿Se mide con datos de producción o con un almacén separado?

## Pendiente
- CTA en `EstadoVacio` de dodgeballmanager y Overtime-Manager (depende de la pregunta 1 y de los eventos).
- Cambios de schema y `npm run tipos` (solo si se decide la colección).
