# Gobierno de datos — Overtime

Catálogo de campos sensibles, dueño, acceso y retención. Documento de primera fase (informe 39): describe, no impone. Las preguntas marcadas como pendientes requieren decisión del dueño.

Jurisdicción: Argentina (Ley 25.326), según DECISIONES.md. No se pide fecha de nacimiento en el registro.

## Campos sensibles

| Campo | Ubicación | Clasificación | Dueño | Quién lee (por la ruta) | Retención |
|---|---|---|---|---|---|
| `Usuario.email` | `src/models/Usuario.js:7` | Personal | Plataforma | Dueño de la cuenta; Super Admin vía `GET /api/usuarios/admin/lista` (`src/routes/usuarios.js:114`, con `verificarToken`, `cargarRolDesdeBD` y `soloAdmin`). Esa consulta excluye `passwordHash` con la proyección `{ passwordHash: 0 }` | Pendiente: no definida |
| `Usuario.passwordHash` | `src/models/Usuario.js:11` (`select: false`) | Secreto | Plataforma | Nadie en consultas normales; solo `routes/usuarios.js:317` con `select('+passwordHash')` para cambio de clave | Mientras exista la cuenta |
| `Usuario.firebaseUid` | `src/models/Usuario.js:13` | Identificador técnico | Plataforma | Backend | Mientras exista la cuenta |
| `Jugador` (datos personales) | `src/models/Jugador/Jugador.js` | Personal | Jugador / organizador | Ver ruta; `GET /api/jugadores/:id` es público, ver nota | Pendiente |
| `Jugador.fechaNacimiento` | `src/models/Jugador/Jugador.js` | Personal (sensible si es menor) | Plataforma | Hoy se devuelve en respuestas públicas; ver DECISIONES.md, acción pendiente | Pendiente |

## Notas

- Campos protegidos contra reescritura: `src/utils/camposProtegidos.js:9` (`_id`, `__v`, `creadoPor`, `createdAt`, `updatedAt`).
- Auditoría de cambios: `src/models/Auditoria.js`, escrita desde `src/services/auditoriaService.js` (CLAUDE.md ya corregido el 2026-12-21).
- Datos de menores: no hay flujo de alta específico (DECISIONES.md). Lo relativo a consentimiento de tutor corresponde al informe 82.

## Pendientes (preguntas exactas)

1. ¿Cuánto tiempo se guardan datos de partidos y jugadores de temporadas anteriores?
2. ¿Cuál es la retención de `Usuario.email` tras dar de baja una cuenta?
3. ¿Quién es el responsable del tratamiento de datos: el dueño o una entidad?
4. ¿Se elimina `fechaNacimiento` del schema, además de quitarlo de las respuestas públicas (DECISIONES.md)?
