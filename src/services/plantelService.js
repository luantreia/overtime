import JugadorEquipo from '../models/Jugador/JugadorEquipo.js';
import { vigenteEn } from './jugadoresElegiblesService.js';

/** Contratos aceptados del equipo; con `vigenteEn` se sabe quién estaba cada día. */
export const contratosDelEquipo = (equipoId) =>
  JugadorEquipo.find({ equipo: equipoId, estado: 'aceptado' }).select('jugador desde hasta').lean();

/**
 * Los jugadores con contrato vigente en una fecha dada, sin repetidos.
 *
 * - La referencia es la fecha DEL ENTRENAMIENTO, no hoy: la asistencia de enero cargada en marzo
 *   convoca al plantel de enero. Es la misma regla que la convocatoria de un partido (`vigenteEn`).
 * - Se deduplica: quien se fue y volvió tiene dos contratos aceptados, y sin esto el insertMany de la
 *   convocatoria choca contra el índice único {entrenamiento, jugador}.
 */
export const jugadoresVigentes = (contratos, fecha) =>
  [...new Set(contratos.filter((c) => vigenteEn(c, fecha)).map((c) => String(c.jugador)))];

export const plantelVigenteEn = async (equipoId, fecha) => jugadoresVigentes(await contratosDelEquipo(equipoId), fecha);
