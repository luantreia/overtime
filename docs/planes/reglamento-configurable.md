# Plan: reglamento configurable por el organizador

Estado: **propuesta, no implementada.** Origen: pedido del dueño (Ronda 2, DECISIONES.md): el organizador debe poder adaptar el reglamento a su formato: ida y vuelta o no, agrupación por jornada, designación de canchas, y otras reglas.

## Qué existe hoy (verificado en código)

| Pieza | Dónde | Qué hace |
|---|---|---|
| Tipo de fase | `overtime/src/models/Competencia/Fase.js:10` | `tipo`: `grupo`, `liga`, `playoff`, `promocion`, `otro` |
| Criterios de desempate | `Fase.js:43-56` | Lista ordenada de criterios (`PUNTOS`, `DIF_SETS`, `CARA_A_CARA`...) con `criterio: global / por_grupo` |
| Destino de ganadores/perdedores | `Fase.js:58-60` | `destinoGanadores` / `destinoPerdedores` (referencias a otra `Fase`) |
| Estrategia de sembrado | `Fase.js:61-64` | `posicion_directa`, `manual`, `aleatorio` |
| Playoff | `Fase.js:67-73` | `playoff.formato` (`simple`, `doble_eliminacion`), `playoff.idaYVuelta`, `playoff.tercerPuesto`, `playoff.rondasConConsolacion` |
| Jornada | `overtime/src/models/Partido/Partido.js:18` | Texto libre (`"5ª Fecha"`), agrupa partidos de una fecha |
| Cancha y sede | `Partido.js:54-55`; validación en `Partido.js:238-244` | `cancha` texto libre, valida pertenencia a la sede si la sede tiene canchas cargadas |
| Fecha confirmada | `Partido.js:49-52` | `fecha` obligatoria; `fechaConfirmada: false` para fechas de relleno |
| Generación de fixture | `overtime/src/routes/Competencias/fases.js:100` (`POST /:id/generar-fixture`) | Despacha por tipo a `generarRoundRobinPorDivision` (`utils/fixtureGenerator.js:3`), `generarRoundRobinPorGrupo` (`utils/generarPorGrupo.js:2`) o `generarEliminatoriaDirecta` (`utils/generarEliminatoria.js:4`) vía `utils/generadorFixturePorTipo.js:18` |

## Brecha principal (verificado)

- **`playoff.idaYVuelta` y `playoff.tercerPuesto` se guardan pero ningún generador los lee.** `git grep` de `idaYVuelta` y `tercerPuesto` en `overtime/src` solo da el schema. Es decir: el campo existe, la regla no. Un organizador que elige ida y vuelta hoy no obtiene nada distinto.
- `formato: 'doble_eliminacion'` se acepta en el schema pero no hay generador (ya anotado en BACKLOG.md, origen 24).
- Las reglas de jornada y cancha son texto libre, sin plantilla ni validación de calendario.

## Modelo propuesto

Un objeto `reglamento` en `Competencia` (o por `Fase`, según decisión, ver preguntas), con valores por defecto para que las competencias existentes no cambien:

```
reglamento: {
  version: Number,                  // para no romper competencias ya en curso
  fase: {
    vueltas: { type: Number, enum: [1, 2], default: 1 },        // 1 = única, 2 = ida y vuelta
    puntosPorGanar, puntosPorEmpatar, puntosPorPerder: Number,
    criteriosDesempate: [String],   // ya existe en Fase; mover o referenciar
    clasifican: Number              // cuántos pasan a la siguiente fase
  },
  calendario: {
    agruparPorJornada: Boolean,
    partidosPorJornada: Number,     // opcional
    jornadaFormato: String          // "N.ª Fecha" u otro, reemplaza el texto libre
  },
  canchas: {
    modo: { type: String, enum: ['libre', 'por_sede', 'designada'] },
    asignacion: [{ cancha: String, sede: ObjectId, fechas: [Date] }]
  },
  playoff: { /* lo que ya existe, más tercerPuesto e idaYVuelta con generador */ },
  sets: { cantidadSets, puntosPorSet, minimoDiferencia }   // si varía por competencia
}
```

Decisiones de diseño sugeridas (a confirmar):
- Editar el reglamento **solo antes de generar el fixture** (`Competencia.estado` en `en_creacion` o fase sin partidos). Después, cambios = solicitud de edición (flujo de `SolicitudEdicion`, `overtime/src/config/solicitudesMeta.js`), porque cambian resultados ya cargados.
- Validación en backend con un esquema cerrado. Nada de `[key: string]: any` (ver CLAUDE.md, deriva de tipos).
- Tipos generados con `npm run tipos` para los enums nuevos.

## Pantallas a tocar (Overtime-Organizaciones)

- `src/features/competencias/` — `CompetenciaDetallePage.tsx` y `CompetenciasOrgPage.tsx`: alta y edición de la competencia; nueva sección "Reglamento" con el formulario.
- Pantalla de fases (dentro del detalle de competencia): selector de vueltas (única / ida y vuelta), criterios de desempate, cantidad de clasificados.
- Pantalla de calendario/fixture: opción agrupar por jornada, plantilla de nombre de jornada, y asignación de canchas por sede (`src/features/sedes/`).
- Vista previa: mostrar al organizador el fixture resultante antes de confirmar la generación.
- Overtime-Public solo lee el reglamento para mostrarlo; no lo edita.

## Preguntas para el dueño

1. ¿El reglamento vive por **competencia** o por **fase**? (Ej.: ida y vuelta en la fase de liga y partido único en playoff.)
2. ¿Qué pasa con una competencia que ya tiene partidos cuando el organizador cambia el reglamento? ¿Bloquear, o permitir como solicitud de edición?
3. ¿`idaYVuelta` y `tercerPuesto` se implementan en esta tanda, o se dejan para cuando exista `doble_eliminacion`?
4. ¿Las canchas son texto libre por ahora, o hay que obligar a elegirlas de la sede?
5. ¿Qué "otras reglas" necesita el organizador de forma concreta? Hace falta una lista (puntos por victoria/empate, límite de sets, tiempo de partido, sanciones por tarjetas).
6. ¿Quién puede editar el reglamento: solo el admin de la competencia, o también el admin general?

## Fuera de alcance de este plan

- No se toca el motor de desempate (`overtime/src/services/StandingsService.js`) en esta fase; solo se lee el reglamento.
- Pasarela de pagos, WhatsApp y pentest no entran aquí.

Ver también: `docs/planes/pipeline-torneo.md` y `docs/planes/herramientas-creadores-torneos.md`.
