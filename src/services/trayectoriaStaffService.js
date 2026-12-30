// services/trayectoriaStaffService.js
//
// Lo que alguien hizo en el cuerpo técnico, para su ficha pública. Sale de dos lados: el staff del
// equipo (EtapaStaff, por cuenta) y los contratos como entrenador (JugadorEquipo, por ficha).
import EtapaStaff from '../models/Equipo/EtapaStaff.js';
import Equipo from '../models/Equipo/Equipo.js';
import MiembroEquipo from '../models/Equipo/MiembroEquipo.js';
import JugadorEquipo from '../models/Jugador/JugadorEquipo.js';
import Partido from '../models/Partido/Partido.js';
import { iniciosDe } from './etapasStaffService.js';

const DIA = 86400000;
// Quien sale y vuelve enseguida (o renueva el contrato) no empezó de nuevo.
const PAUSA_MAXIMA = 30 * DIA;
const CARGOS = { entrenador: 'Director técnico', video_analista: 'Videoanalista', preparador_fisico: 'Preparador físico' };

/** Une las etapas del mismo cargo en el mismo equipo que se pisan o casi. */
export function unirEtapas(etapas) {
  const unidas = [];
  for (const e of [...etapas].sort((a, b) => a.desde - b.desde)) {
    const previa = unidas.findLast((u) => u.equipo === e.equipo && u.rol === e.rol);
    if (previa && (!previa.hasta || e.desde - previa.hasta <= PAUSA_MAXIMA)) {
      if (previa.hasta && (!e.hasta || e.hasta > previa.hasta)) previa.hasta = e.hasta;
      // El mismo trabajo cargado en los dos lados: vale el nombre que se eligió en el staff.
      if (e.cargo === CARGOS[e.rol]) previa.cargo = e.cargo;
    } else unidas.push({ ...e });
  }
  return unidas;
}

const finDelDia = (f) => (f.getTime() % DIA === 0 ? new Date(f.getTime() + DIA - 1) : f);

async function etapasPorCuenta(userId) {
  if (!userId) return [];
  const usuarioId = String(userId);
  const [etapas, miembros] = await Promise.all([
    EtapaStaff.find({ usuarioId }).lean(),
    MiembroEquipo.find({ usuarioId, estado: 'activo' }).lean(),
  ]);
  // Los que ya estaban antes de llevar la historia: todavía no tienen etapa.
  const conHistoria = new Set(etapas.map((e) => String(e.equipo)));
  const sinHistoria = miembros.filter((m) => !conHistoria.has(String(m.equipo)));
  const inicios = await iniciosDe(sinHistoria);
  return [
    ...etapas,
    ...sinHistoria.flatMap((m, i) => Object.entries(inicios[i]).map(([rol, desde]) => ({ equipo: m.equipo, rol, desde, hasta: null }))),
  ].map((e) => ({ equipo: String(e.equipo), rol: e.rol, cargo: CARGOS[e.rol], desde: e.desde, hasta: e.hasta }));
}

async function etapasPorContrato(jugadorId, ahora) {
  const contratos = await JugadorEquipo.find({ jugador: jugadorId, rol: 'entrenador' }).lean();
  return contratos.map((c) => {
    const hasta = c.hasta ? finDelDia(c.hasta) : c.estado === 'baja' ? c.updatedAt : null;
    return {
      equipo: String(c.equipo),
      rol: 'entrenador',
      cargo: 'Entrenador',
      desde: c.desde ?? c.fechaAceptacion ?? c.createdAt,
      hasta: hasta && hasta < ahora ? hasta : null,
    };
  }).filter((e) => e.desde <= ahora);
}

export async function trayectoriaDeJugador(jugador) {
  const ahora = new Date();
  const etapas = unirEtapas((await Promise.all([etapasPorCuenta(jugador.userId), etapasPorContrato(jugador._id, ahora)])).flat());
  if (!etapas.length) return [];

  const equipos = [...new Set(etapas.map((e) => e.equipo))];
  const [datos, partidos] = await Promise.all([
    Equipo.find({ _id: { $in: equipos } }).select('nombre escudo').lean(),
    Partido.find({
      estado: 'finalizado',
      fecha: { $gte: new Date(Math.min(...etapas.map((e) => e.desde))) },
      $or: [{ equipoLocal: { $in: equipos } }, { equipoVisitante: { $in: equipos } }],
    }).select('fecha equipoLocal equipoVisitante marcadorLocal marcadorVisitante').lean(),
  ]);
  const equipoDe = new Map(datos.map((e) => [String(e._id), e]));

  return etapas
    .filter((e) => equipoDe.has(e.equipo))
    .map((e) => {
      const balance = { ganados: 0, empatados: 0, perdidos: 0 };
      for (const p of partidos) {
        const local = String(p.equipoLocal) === e.equipo;
        if (!local && String(p.equipoVisitante) !== e.equipo) continue;
        if (p.fecha < e.desde || (e.hasta && p.fecha > e.hasta)) continue;
        const diferencia = ((p.marcadorLocal ?? 0) - (p.marcadorVisitante ?? 0)) * (local ? 1 : -1);
        balance[diferencia > 0 ? 'ganados' : diferencia < 0 ? 'perdidos' : 'empatados'] += 1;
      }
      return { ...e, equipo: equipoDe.get(e.equipo), partidos: balance.ganados + balance.empatados + balance.perdidos, ...balance };
    })
    .sort((a, b) => (!b.hasta - !a.hasta) || b.desde - a.desde);
}
