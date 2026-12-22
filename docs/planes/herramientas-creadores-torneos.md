# Herramientas para creadores de torneos: investigación y brechas

Estado: **investigación.** No implementa nada. Pedido del dueño (Ronda 2): mejorar las herramientas de los creadores de torneos para todas las opciones que necesiten, y definir el pipeline completo desde la creación hasta el cierre. El pipeline detallado está en `docs/planes/pipeline-torneo.md`.

## 1. Qué ofrecen las plataformas del mercado

Búsqueda realizada el 2026-12-21 (una pasada, fuentes de comparativas; no se verificó precio ni función en el sitio de cada proveedor):

- **Challonge**: generador de brackets liviano, plan gratuito, con ligas, entradas (ticketing) y análisis. Fuente: [Best Tournament Software reviews](https://www.lilachbullock.com/best-tournament-software/), [SourceForge Challonge listing](https://sourceforge.net/software/tournament-management/usa/).
- **Toornament**: orientado a esports pero con ligas; publicación con marca propia (white-label), comunidad y planes por torneo. Fuente: [SourceForge Toornament](https://www.sourceforge.net/software/product/Toornament), [Toornament Admins](https://toornament.com/en_US/p/tournament-admins).
- **LeagueApps**: fuerte en programas con inscripción y pagos; une inscripción, tabla y calendario. Fuente: [Tournament Managers (AlternativeTo)](https://alternativeto.net/feature/tournament-manager/).
- **Score7 / SportNinja**: eliminación simple y doble, liga, formatos multietapa con grupos y llaves; SportNinja apunta a deporte amateur. Fuente: [Top 10 tournament software 2026](https://gitnux.org/best/tournament-management-software/), [League Software](https://teamlinkt.com/?p=7892).

Lectura: el mercado se divide entre **generador de llaves** (rápido, sin calendario ni pagos) y **sistema de gestión de liga** (inscripción, pagos, calendario, tabla, comunicación). Overtime apunta al segundo, con la particularidad de estadísticas y rating.

## 2. Herramientas que necesita un creador de torneos

Agrupadas por etapa y marcadas con el estado en Overtime (verificado en código; ver pipeline para las referencias de archivo):

| Necesidad | Plataformas típicas | Overtime hoy |
|---|---|---|
| Formatos: liga, grupos, eliminación simple, doble eliminación, ida y vuelta | Challonge, Toornament, Score7 | Liga, grupos y eliminación simple existen (`utils/generarPorGrupo.js`, `generarEliminatoria.js`). Doble eliminación: no (`Fase.js:69`). Ida y vuelta: campo sin generador (`Fase.js:70`). |
| Reglamento y desempate configurable | Toornament, LeagueApps | Criterios de desempate existen (`Fase.js:43`). Resto del reglamento: no configurable. |
| Inscripción de equipos (solicitud, aceptación) | LeagueApps | Existe por solicitud y contrato (`equiposCompetencia.js`). Sin formulario de inscripción abierta verificado. |
| Calendario por jornada y canchas | LeagueApps, SportNinja | `jornada` texto libre (`Partido.js:18`); cancha ligada a sede (`Partido.js:240`). Sin vista de calendario por jornada verificada. |
| Asignación de árbitro/mesa | SportNinja | Existe (`asignacionesPartido.js`). |
| Partido en vivo y video | Toornament (marcador en vivo) | Muy fuerte: Overtime-Partido, overlay, TV, video (`server.js:413`, `routes/tv.js`). Diferencial. |
| Tabla pública y estadísticas | Todas | Existe (`fases.js:337`, `estadisticas.js`). |
| Pagos e inscripción paga | LeagueApps | No. Pasarela: bloqueada hasta asesoramiento legal (informes 49, 85, 86). |
| Comunicación (avisos, mails) | LeagueApps, Challonge | Notificaciones internas (`notificaciones.js`). Mailer: no verificado en main (tarea del dueño). |
| Publicación con marca propia | Toornament | No. |
| Cierre y archivo de temporada | LeagueApps | Cierre de fase existe (`fases.js:571`). Cierre de competencia: falta (`Competencia.js:43` sin transición). |

## 3. Brechas priorizadas

1. **Cerrar la competencia** (etapa 28 del pipeline). Sin esto, un torneo nunca termina en el sistema. Alta prioridad, bajo costo.
2. **Reglamento configurable** (`reglamento-configurable.md`): ida y vuelta, vueltas, jornadas, canchas. Alta prioridad: lo pidió el dueño.
3. **Calendario por jornada**: vista y edición masiva de fecha y cancha por jornada. Media-alta.
4. **Doble eliminación y tercer puesto**: tarea grande, con su pipeline (DECISIONES.md). Media.
5. **Inscripción abierta** con enlace para el DT. Media; depende de decidir si el público puede inscribirse sin cuenta.
6. **Publicación controlada** (validar antes de pasar de `en_creacion` a `programada`: fixture generado, equipos completos, canchas asignadas). Media.
7. **Pagos**: no antes de asesoramiento legal.

## 4. Preguntas para el dueño

1. ¿Un torneo se cierra a mano por el organizador, o también se cierra solo cuando terminan todos sus partidos?
2. ¿La inscripción de equipos será pública (con enlace) o solo por invitación del organizador?
3. ¿Hace falta cobrar inscripciones dentro de la app? (Bloqueado por la decisión de pagos.)
4. ¿Qué formatos son prioritarios para el primer torneo real: liga, grupos + eliminación, o doble eliminación?

## 5. Qué no se hace en este documento

- No se propone migrar a monorepo ni cambiar el stack.
- No se afirma precio ni funciones exactas de los competidores: solo lo que dicen las fuentes citadas, pendiente de revisar en cada sitio.

Ver también: `docs/planes/reglamento-configurable.md`, `docs/planes/pipeline-torneo.md`.
