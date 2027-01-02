import logger from '../utils/logger.js';
import { esOrigenPermitido } from '../config/origenesPermitidos.js';

/**
 * Envío de mails transaccionales.
 *
 * El proyecto todavía no tiene proveedor de mail contratado, así que esto es un
 * adaptador: si hay SMTP configurado usa nodemailer, y si no deja el link en el
 * log del servidor para poder probar el flujo completo en desarrollo.
 *
 * Para activar el envío real:
 *   1. npm install nodemailer
 *   2. definir SMTP_URL (ej: smtps://usuario:pass@smtp.dominio.com:465)
 *      y MAIL_FROM (ej: "Overtime <no-reply@overtime.com>")
 *
 * Mientras SMTP_URL no esté definido, `enviarMail` devuelve delivered:false.
 * Las rutas que lo usan NO fallan por eso: el flujo sigue funcionando y el link
 * queda visible en los logs.
 */

let transportCache;

async function obtenerTransport() {
  if (transportCache !== undefined) return transportCache;

  if (!process.env.SMTP_URL) {
    transportCache = null;
    return transportCache;
  }

  try {
    const nodemailer = await import('nodemailer');
    transportCache = nodemailer.default.createTransport(process.env.SMTP_URL);
    return transportCache;
  } catch (error) {
    logger.warn(
      'SMTP_URL está definido pero no se pudo cargar nodemailer. Instalalo con "npm install nodemailer".'
    );
    transportCache = null;
    return transportCache;
  }
}

export async function enviarMail({ to, subject, text, html }) {
  const transport = await obtenerTransport();

  if (!transport) {
    logger.info(
      `[mail no enviado - sin SMTP configurado] Para: ${to} | Asunto: ${subject}\n${text}`
    );
    return { delivered: false, reason: 'sin-smtp' };
  }

  try {
    await transport.sendMail({
      from: process.env.MAIL_FROM || 'Overtime <no-reply@overtime.local>',
      to,
      subject,
      text,
      html: html || undefined,
    });
    return { delivered: true };
  } catch (error) {
    logger.error('Error enviando mail:', error);
    return { delivered: false, reason: 'error-envio' };
  }
}

/** Base para armar los links que van en los mails (el frontend, no la API). */
export function baseUrlApp(origenPedido) {
  // Si el pedido vino de una de nuestras apps, el link vuelve a esa app (un jugador que pide el
  // reset desde Manager no tiene por qué terminar en el panel de DT). Se valida contra la misma
  // allowlist del CORS, así que un Origin inventado no puede mandar el link a otro dominio.
  const pedido = String(origenPedido || '').replace(/\/+$/, '');
  // El propio backend está en la allowlist del CORS pero no sirve pantallas de reset.
  if (pedido && esOrigenPermitido(pedido) && !pedido.includes('onrender.com')) return pedido;
  const origen = process.env.CLIENT_ORIGIN || '';
  // CLIENT_ORIGIN puede traer varias URLs separadas por coma; usamos la primera.
  return origen.split(',')[0].trim() || 'https://dt.overtimedodgeball.com';
}

export async function enviarMailResetPassword({ to, nombre, token, origen }) {
  const link = `${baseUrlApp(origen)}/reset-password/${token}`;
  return enviarMail({
    to,
    subject: 'Restablecer tu contraseña de Overtime',
    text:
      `Hola ${nombre || ''},\n\n` +
      `Pediste restablecer tu contraseña. Entrá acá para elegir una nueva:\n${link}\n\n` +
      `El link vence en 1 hora. Si no fuiste vos, ignorá este mail.`,
  });
}

/**
 * El email se confirma siempre en Public, se haya creado la cuenta donde se haya creado: las demás
 * apps no tienen esa pantalla. En desarrollo se respeta el localhost que hizo el pedido.
 */
export function urlVerificarEmail(token, origenPedido) {
  const pedido = String(origenPedido || '').replace(/\/+$/, '');
  const base = pedido.startsWith('http://localhost:') ? pedido : 'https://overtimedodgeball.com';
  return `${base}/verificar-email/${token}`;
}

export async function enviarMailVerificacion({ to, nombre, token, origen }) {
  const link = urlVerificarEmail(token, origen);
  return enviarMail({
    to,
    subject: 'Confirmá tu email en Overtime',
    text:
      `Hola ${nombre || ''},\n\n` +
      `Confirmá tu dirección de email entrando acá:\n${link}\n\n` +
      `El link vence en 24 horas.`,
  });
}

/** Respuesta a un reclamo de ficha. Sin esto, quien no vuelve a entrar no se entera. */
export async function enviarMailReclamoResuelto({ to, nombre, jugador, aceptado, motivo }) {
  const base = (process.env.MANAGER_URL || 'https://manager.overtimedodgeball.com').replace(/\/+$/, '');
  return enviarMail({
    to,
    subject: aceptado ? 'Tu ficha de jugador ya es tuya' : 'Respuesta a tu reclamo en Overtime',
    text:
      `Hola ${nombre || ''},\n\n` +
      (aceptado
        ? `Aprobamos tu reclamo: la ficha de ${jugador} ya es tuya. Mirá tus partidos y estadísticas acá:\n${base}/dashboard`
        : `Tu reclamo sobre la ficha de ${jugador} fue rechazado.${motivo ? ` Motivo: ${motivo}` : ''}\n\nPodés ver el detalle acá:\n${base}/notificaciones`),
  });
}

/** Panel de organizaciones: es otra app, y el creador no tiene forma de adivinar la URL. */
export function urlPanelOrganizaciones() {
  return (process.env.ORGANIZACIONES_URL || 'https://organizaciones.overtimedodgeball.com').replace(/\/+$/, '');
}

export async function enviarMailOrganizacionAprobada({ to, nombre, organizacion }) {
  const link = urlPanelOrganizaciones();
  return enviarMail({
    to,
    subject: `Tu organización ${organizacion} ya está lista en Overtime`,
    text:
      `Hola ${nombre || ''},\n\n` +
      `Aprobamos tu organización "${organizacion}". Ya podés armar tus torneos desde el panel de organizaciones:\n${link}\n\n` +
      `Entrá con el mismo usuario y contraseña que usás en Overtime.`,
  });
}

/** Alguien quiere empezar a jugar. El teléfono no va en el mail: se ve sólo en Admin. */
export async function enviarMailPedidoJugar({ to, nombre, zona, sede, actividad }) {
  const base = (process.env.ADMIN_URL || 'https://admin.overtimedodgeball.com').replace(/\/+$/, '');
  const [, mes, dia] = actividad?.dia.split('-') ?? [];
  const cuando = actividad && `el ${dia}/${mes} a las ${actividad.horaInicio}`;
  return enviarMail({
    to,
    subject: actividad ? `${nombre} quiere ir ${cuando}` : `${nombre} quiere jugar en ${zona}`,
    text:
      (actividad
        ? `${nombre} quiere ir a ${actividad.nombre}${actividad.organiza ? ` (${actividad.organiza})` : ''} ${cuando}.${sede ? `\nEs en ${sede}.` : ''}\n\n`
        : `${nombre} (${zona}) quiere empezar a jugar.${sede ? `\nLo pidió desde la sede ${sede}.` : ''}\n\n`) +
      `Escribile por WhatsApp desde acá:\n${base}/pedidos-jugar`,
  });
}
