import mongoose from 'mongoose';
import UsoDiario from '../models/UsoDiario.js';
import Usuario from '../models/Usuario.js';
import { APPS, appDelPedido } from '../config/origenesPermitidos.js';
import { ZONA_POR_DEFECTO } from '../utils/horarioSemanal.js';
import logger from '../utils/logger.js';

const CADA_MS = 10 * 60 * 1000;
const DIA_MS = 24 * 60 * 60 * 1000;

// Las apps consultan esto solas cada 30 segundos: si contara, una pestaña olvidada sería un usuario
// activo todos los días. Abrir la app o volver a ella ya se registra por /api/sesion.
const CONSULTA_AUTOMATICA = /^\/api\/(notificaciones|solicitudes-edicion|plaza)(\/|\?|$)/;

const formatoDia = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_POR_DEFECTO, year: 'numeric', month: '2-digit', day: '2-digit',
});
export const diaDe = (fecha) => formatoDia.format(fecha);

const sumarDias = (dia, n) => new Date(Date.parse(`${dia}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);

/** El lunes de la semana de ese día. */
export const lunesDe = (dia) => sumarDias(dia, -((new Date(`${dia}T00:00:00Z`).getUTCDay() + 6) % 7));

// Última escritura por usuario y app, para no ir a la base en cada pedido. Se vacía al cambiar el día.
const escritos = new Map();
let diaEscritos = null;

/** Anota que la cuenta usó la app. No se espera ni falla: medir no puede romper ni demorar un pedido. */
export const registrarUso = (req, usuario, ahora = new Date()) => {
  const app = appDelPedido(req);
  if (!app || !usuario || mongoose.connection.readyState !== 1) return undefined;
  if (req.method === 'GET' && CONSULTA_AUTOMATICA.test(req.originalUrl)) return undefined;

  const dia = diaDe(ahora);
  if (dia !== diaEscritos) {
    escritos.clear();
    diaEscritos = dia;
  }
  const clave = `${usuario}|${app}`;
  if (ahora - (escritos.get(clave) ?? 0) < CADA_MS) return undefined;
  escritos.set(clave, ahora);

  return UsoDiario.updateOne(
    { usuario: String(usuario), app, dia },
    { $max: { ultimoAcceso: ahora } },
    { upsert: true },
  ).catch((err) => {
    escritos.delete(clave);
    logger.warn({ message: 'No se pudo registrar el uso', error: err?.message });
  });
};

/** { [usuario]: { [app]: último acceso } } */
export const ultimosAccesos = async () => {
  const filas = await UsoDiario.aggregate([
    { $group: { _id: { usuario: '$usuario', app: '$app' }, ultimo: { $max: '$ultimoAcceso' } } },
  ]);
  const res = {};
  for (const { _id, ultimo } of filas) (res[_id.usuario] ??= {})[_id.app] = ultimo;
  return res;
};

/**
 * Cuentas distintas por semana (lunes a domingo, hora argentina), la más nueva primero. Sin los
 * administradores, que con pocos usuarios taparían el dato. Sólo desde que se mide: antes no hay
 * ceros, hay falta de datos.
 */
export const activosPorSemana = async (cantidad = 8, ahora = new Date()) => {
  const actual = lunesDe(diaDe(ahora));
  const primero = await UsoDiario.findOne().sort({ dia: 1 }).select('dia').lean();
  if (!primero) return { desde: null, semanas: [] };

  const [cuentas, filas] = await Promise.all([
    Usuario.find({ rol: { $ne: 'admin' } }).select('_id').lean(),
    UsoDiario.find({ dia: { $gte: sumarDias(actual, -7 * (cantidad - 1)) } }).select('usuario app dia').lean(),
  ]);
  const cuentan = new Set(cuentas.map((u) => u._id));

  const semanas = [];
  for (let i = 0; i < cantidad; i += 1) {
    const inicio = sumarDias(actual, -7 * i);
    const fin = sumarDias(inicio, 6);
    if (fin < primero.dia) break;
    const deLaSemana = filas.filter((f) => f.dia >= inicio && f.dia <= fin && cuentan.has(f.usuario));
    const distintos = (lista) => new Set(lista.map((f) => f.usuario)).size;
    semanas.push({
      inicio,
      fin,
      enCurso: i === 0,
      total: distintos(deLaSemana),
      porApp: Object.fromEntries(APPS.map((app) => [app, distintos(deLaSemana.filter((f) => f.app === app))])),
    });
  }
  return { desde: primero.dia, semanas };
};
