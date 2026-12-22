# Retención y cohortes — borrador

## Datos disponibles (verificado)
- Fechas de creación: `createdAt` en `overtime/src/models/Notificacion.js` y `overtime/src/models/Feedback.js`.
- `emailVerificadoEn` en `overtime/src/models/Usuario.js`. No mide uso.
- No hay evento de "última actividad" por usuario.
- Colección `Notificacion`: TTL de 90 días (`overtime/src/models/Notificacion.js:44`, `expireAfterSeconds`). Los documentos se borran a los 90 días: no sirve para cohortes de más de 90 días.

## Evento de uso (propuesta, pendiente de decisión)
- DT: convoca o responde.
- Jugador: responde una convocatoria.
- Organizador: carga un partido.

## Pendiente
- Script de solo lectura `overtime/scripts/cohortesRetencion.js`: no escrito en esta rama (requiere decidir el evento de uso).
- Ejecución contra copia de datos o producción: decisión humana. No leer `MONGO_URI`.
- Decisión humana: ¿cuenta como retenido cualquier acción o solo la de uso?
