# Uso en cancha — criterios

## Criterios
- Máximo 2 toques para las acciones frecuentes (registrar punto, cambiar de set).
- Botones de al menos 48px.
- Contraste alto y estado de conexión visible.

## Estado actual (verificado)
- Timer en memoria: `overtime/src/services/TimerManager.js`; cámaras: `overtime/src/services/CameraManager.js`. No persisten (CLAUDE.md).
- Eventos de set: `overtime/src/routes/eventosSet.js`, `overtime/src/services/eventoSetService.js`.
- Reloj en vivo: `overtime/src/services/relojEnVivoService.js`.
- Sin estrategia offline en Overtime-Partido (ver informe 08).

## Pendiente
- Conteo de toques en Overtime-Partido: no hecho.
- Indicador de conexión en Overtime-Partido: no implementado; requiere leer el código del socket antes.
- Confirmar que `relojEnVivoService.js` reanuda al reconectar: no verificado.
- Prueba manual en dispositivo real: no hecha.
- Decisión humana: ¿el timer debe persistirse ante reinicio de Render? ¿Operación offline completa o solo aviso?
