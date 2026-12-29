import { getIo } from '../services/socketRegistry.js';
import { RX_NAVEGADOR } from '../services/interaccionTvService.js';

/**
 * Cuánta gente está mirando cada canal de Overtime TV. No pide login.
 *
 * El cliente emite `tv:mirar` { salas, navegador } al entrar y cada vez que cambia lo que mira
 * (`salas: []` = está en la página pero no mira ningún canal). Recibe `tv:mirando`
 * { salas: { [sala]: personas } } en la respuesta y en cada cambio.
 *
 * Cuenta personas, no pestañas: varias conexiones del mismo navegador suman una. Con menos de
 * MINIMO_VISIBLE no se informa nada, para que la TV no parezca vacía.
 *
 * Vive en memoria: si el servidor se reinicia, se rearma cuando los clientes se reconectan. Con
 * más de una instancia del backend habría que llevarlo afuera (Redis).
 */
export const MINIMO_VISIBLE = 3;
const ROOM = 'tv:presencia';
const ESPERA_AVISO_MS = 2000;
/** Las mismas salas del chat, más el canal fijo `en-vivo`. Un vivo cuenta para su canal y para la transmisión. */
const RX_SALA = /^(tv|canal:(en-vivo|[a-f0-9]{24})|vivo:[\w-]{11})$/;
const MAXIMO_SALAS = 2;

const conexiones = new Map(); // socket.id → { navegador, salas }
let ultimoAviso = '{}';
let avisoPendiente = null;

export function presenciaVisible() {
  const personas = new Map();
  for (const { navegador, salas } of conexiones.values()) {
    for (const s of salas) {
      if (!personas.has(s)) personas.set(s, new Set());
      personas.get(s).add(navegador);
    }
  }
  return Object.fromEntries([...personas].filter(([, p]) => p.size >= MINIMO_VISIBLE).map(([s, p]) => [s, p.size]).sort());
}

// Junta los cambios seguidos en un solo aviso, y no avisa si los números visibles no cambiaron.
function avisar() {
  if (avisoPendiente) return;
  avisoPendiente = setTimeout(() => {
    avisoPendiente = null;
    const salas = presenciaVisible();
    const texto = JSON.stringify(salas);
    if (texto === ultimoAviso) return;
    ultimoAviso = texto;
    getIo()?.to(ROOM).emit('tv:mirando', { salas });
  }, ESPERA_AVISO_MS);
  avisoPendiente.unref?.();
}

export function registerPresenciaTvSockets(socket) {
  socket.on('tv:mirar', (datos, listo) => {
    const { salas, navegador } = datos ?? {};
    const ok = Array.isArray(salas) && salas.length <= MAXIMO_SALAS
      && salas.every((s) => typeof s === 'string' && RX_SALA.test(s))
      && typeof navegador === 'string' && RX_NAVEGADOR.test(navegador);
    if (ok) {
      conexiones.set(socket.id, { navegador, salas });
      socket.join(ROOM);
      avisar();
    }
    if (typeof listo === 'function') listo(ok ? { ok, salas: presenciaVisible() } : { ok });
  });

  const salir = () => {
    socket.leave(ROOM);
    if (conexiones.delete(socket.id)) avisar();
  };
  socket.on('tv:salir', salir);
  socket.on('disconnect', salir);
}
