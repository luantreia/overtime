# Reglas de formularios en móvil

## Reglas
1. Input con font-size de 16px en móvil (evita zoom en iOS). Ya es el valor de `overtime-kit` v0.15.0 (ver CLAUDE.md, sección overtime-kit); verificar en el componente antes de cambiar nada.
2. Botón primario de 44px de alto mínimo.
3. `type` y `inputMode` correctos: `email`, `tel`, `number`.
4. Validación al salir del campo, no al enviar.
5. El botón de acción no queda tapado por el teclado.

## Auditoría de formularios
Pendiente. Búsqueda de `<input` y `<select` en `Overtime-Manager`, `dodgeballmanager` y `Overtime-Partido` con archivo:línea. No ejecutada en esta rama.

## Pendiente
- Correcciones de componente en `overtime-kit`: requieren commit de `dist/` y tag nuevo. Los tags son decisión del dueño (prohibido crearlos en esta tarea).
- Correcciones de cada app: pendientes de la auditoría.
- Decisión del dueño: ¿se sube un tag para este cambio o se espera un lote mayor?
