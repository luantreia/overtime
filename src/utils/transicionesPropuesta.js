// Transiciones de PropuestaIngesta. Funciones puras: las rutas las usan para decidir
// qué se puede tocar, y los tests las cubren sin base de datos.
//
// Solo se revisa una propuesta que sigue en 'propuesta'. Las ya aprobadas, rechazadas o
// cargadas son historial y no vuelven a cambiar por esta vía.

export const ESTADO_PROPUESTA = 'propuesta';
export const ESTADO_APROBADA = 'aprobada';
export const ESTADO_RECHAZADA = 'rechazada';

export const puedeAprobar = (estado) => estado === ESTADO_PROPUESTA;
export const puedeRechazar = (estado) => estado === ESTADO_PROPUESTA;

// Filtro de Mongo para aprobar o rechazar un bloque entero: solo lo pendiente.
export const filtroBloquePendiente = (lote, bloque) => ({
    lote,
    bloque,
    estado: ESTADO_PROPUESTA,
});

// Cambios a aplicar al revisar una propuesta.
export const cambioAprobacion = ({ usuarioId, ahora }) => ({
    estado: ESTADO_APROBADA,
    revisadoPor: usuarioId,
    revisadoEn: ahora,
});

export const cambioRechazo = ({ usuarioId, ahora, motivo }) => ({
    estado: ESTADO_RECHAZADA,
    revisadoPor: usuarioId,
    revisadoEn: ahora,
    motivoRechazo: motivo,
});

// Validación del motivo de rechazo: obligatorio y no vacío.
export const motivoValido = (motivo) => typeof motivo === 'string' && motivo.trim().length > 0;
