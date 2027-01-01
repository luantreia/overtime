import mongoose from 'mongoose';

import Equipo from '../models/Equipo/Equipo.js';
import Competencia from '../models/Competencia/Competencia.js';
import Jugador from '../models/Jugador/Jugador.js';
import Organizacion from '../models/Organizacion.js';
import Usuario from '../models/Usuario.js';
import Temporada from '../models/Competencia/Temporada.js';

import JugadorEquipo from '../models/Jugador/JugadorEquipo.js';
import JugadorTemporada from '../models/Jugador/JugadorTemporada.js';
import EquipoCompetencia from '../models/Equipo/EquipoCompetencia.js';
import ParticipacionTemporada from '../models/Equipo/ParticipacionTemporada.js';
import ParticipacionFase from '../models/Equipo/ParticipacionFase.js';
import Partido from '../models/Partido/Partido.js';
import EquipoPartido from '../models/Equipo/EquipoPartido.js';

import EstadisticasEquipoPartido from '../models/Equipo/EstadisticasEquipoPartido.js';
import EstadisticasJugadorPartido from '../models/Jugador/EstadisticasJugadorPartido.js';
import EstadisticasJugadorSet from '../models/Jugador/EstadisticasJugadorSet.js';
import SetPartido from '../models/Partido/SetPartido.js';
// Se usaba sin importar en el caso 'estadisticasJugadorPartido': resolver los
// aprobadores de ese tipo tiraba ReferenceError.
import JugadorPartido from '../models/Jugador/JugadorPartido.js';
import PlanillaEquipo from '../models/Equipo/PlanillaEquipo.js';
import Sede from '../models/Sede/Sede.js';
import { adminsDeLaOrganizacion } from './notificacionService.js';
import { gestoresDelEquipo } from './gestionEquiposService.js';
import { respondenPrimero } from '../utils/reclamosJugador.js';

function extraerIds(doc, campos = []) {
  const ids = new Set();
  if (!doc) return [];
  
  // Si pasamos el documento directo (ej. un Equipo)
  if (doc.creadoPor && campos.length === 0) ids.add(doc.creadoPor.toString());
  if (Array.isArray(doc.administradores) && campos.length === 0) {
    doc.administradores.forEach(a => ids.add(a.toString()));
  }

  // Si buscamos en subcampos
  for (const campo of campos) {
    const obj = doc[campo];
    if (obj) {
      if (obj.creadoPor) ids.add(obj.creadoPor.toString());
      if (Array.isArray(obj.administradores)) {
        obj.administradores.forEach(a => ids.add(a.toString()));
      }
    }
  }
  return Array.from(ids);
}

async function getAdminSistemaIds() {
  const admins = await Usuario.find({ rol: 'admin' }).select('_id').lean();
  return admins.map(u => u._id.toString());
}

/**
 * Retorna los administradores involucrados en una solicitud, agrupados por rol/entidad.
 * @param {string} tipo 
 * @param {string} entidadId 
 * @param {object} datosPropuestos 
 * @param {{creadoPor?: any, escaladaEn?: Date}} solicitud la solicitud (sólo la usan los reclamos de jugador)
 * @returns {Promise<{ all: string[], grupos: Record<string, string[]> }>}
 */
export async function obtenerAdminsParaSolicitud(tipo, entidadId, datosPropuestos = {}, solicitud = {}) {
  const grupos = {};

  // Helper para normalizar arrays de IDs
  const toIds = (arr) => arr.map(x => x?.toString?.() || x);

  if (tipo.startsWith('jugador-equipo-')) {
    let equipo = null, jugador = null;

    if (tipo === 'jugador-equipo-crear') {
      const { equipoId, jugadorId } = datosPropuestos;
      const [eq, jug] = await Promise.all([
        equipoId ? Equipo.findById(equipoId).select('administradores creadoPor') : null,
        jugadorId ? Jugador.findById(jugadorId).select('administradores creadoPor') : null,
      ]);
      equipo = eq;
      jugador = jug;
    } else {
      // editar o eliminar
      let contrato = null;
      if (entidadId) {
        contrato = await JugadorEquipo.findById(entidadId)
          .populate('equipo', 'administradores creadoPor')
          .populate('jugador', 'administradores creadoPor');
      }
      if (!contrato && datosPropuestos.contratoId) {
        contrato = await JugadorEquipo.findById(datosPropuestos.contratoId)
          .populate('equipo', 'administradores creadoPor')
          .populate('jugador', 'administradores creadoPor');
      }
      if (contrato) {
        equipo = contrato.equipo;
        jugador = contrato.jugador;
      }
    }

    // La organización que administra el equipo decide como el equipo. Va también aparte para que el
    // aviso le llegue a su app.
    grupos.gestores = equipo ? await gestoresDelEquipo(equipo._id) : [];
    grupos.equipo = [...new Set([...extraerIds(equipo), ...grupos.gestores])];
    grupos.jugador = extraerIds(jugador);

    if (!grupos.equipo.length && !grupos.jugador.length) {
      grupos.global = await getAdminSistemaIds();
    }

  } else if (tipo.startsWith('participacion-temporada-')) {
    let equipo = null, competencia = null;

    if (tipo === 'participacion-temporada-crear') {
      // dodgeballmanager mandaba { equipo, temporada } hasta 1a37fe3: las pendientes viejas
      // siguen con esas claves.
      const equipoId = datosPropuestos?.equipoId ?? datosPropuestos?.equipo;
      const temporadaId = datosPropuestos?.temporadaId ?? datosPropuestos?.temporada;
      const [eq, temp] = await Promise.all([
        equipoId ? Equipo.findById(equipoId).select('administradores creadoPor') : null,
        temporadaId ? Temporada.findById(temporadaId).populate('competencia', 'administradores creadoPor') : null,
      ]);
      equipo = eq;
      competencia = temp?.competencia;
    } else {
      let pt = null;
      const id = entidadId || datosPropuestos.participacionTemporadaId;
      if (id) {
        pt = await ParticipacionTemporada.findById(id)
          .populate('equipo', 'administradores creadoPor')
          .populate({ path: 'temporada', populate: { path: 'competencia', select: 'administradores creadoPor' } });
      }
      if (pt) {
        equipo = pt.equipo;
        competencia = pt.temporada?.competencia;
      }
    }

    grupos.equipo = extraerIds(equipo);
    grupos.competencia = extraerIds(competencia);

    if (!grupos.equipo.length && !grupos.competencia.length) {
      grupos.global = await getAdminSistemaIds();
    }

  } else if (tipo.startsWith('jugador-temporada-')) {
    let equipo = null, competencia = null;

    if (tipo === 'jugador-temporada-crear') {
      const { jugadorEquipoId, participacionTemporadaId } = datosPropuestos;
      const [je, pt] = await Promise.all([
        jugadorEquipoId ? JugadorEquipo.findById(jugadorEquipoId).populate('equipo', 'administradores creadoPor') : null,
        participacionTemporadaId ? ParticipacionTemporada.findById(participacionTemporadaId).populate('equipo', 'administradores creadoPor').populate({ path: 'temporada', populate: { path: 'competencia', select: 'administradores creadoPor organizacion' } }) : null
      ]);
      // La lista completa la manda siempre el equipo: la aprueba sólo la organización.
      equipo = datosPropuestos.jugadorEquipoIds ? null : je?.equipo || pt?.equipo;
      competencia = pt?.temporada?.competencia;
    } else {
      let jt = null;
      const id = entidadId || datosPropuestos.jugadorTemporadaId;
      if (id) {
        jt = await JugadorTemporada.findById(id)
          .populate({ path: 'participacionTemporada', populate: { path: 'temporada', populate: { path: 'competencia', select: 'administradores creadoPor organizacion' } } })
          .populate({ path: 'jugadorEquipo', populate: { path: 'equipo', select: 'administradores creadoPor' } });
      }
      if (jt) {
        equipo = jt.jugadorEquipo?.equipo;
        competencia = jt.participacionTemporada?.temporada?.competencia;
      }
    }

    grupos.equipo = extraerIds(equipo);
    // Quien administra la organización puede no figurar en la competencia, y también decide.
    const deLaOrg = competencia?.organizacion ? await adminsDeLaOrganizacion(competencia.organizacion) : [];
    grupos.competencia = [...new Set([...extraerIds(competencia), ...deLaOrg])];

    if (!grupos.equipo.length && !grupos.competencia.length) {
      grupos.global = await getAdminSistemaIds();
    }

  } else {
    // Lógica legacy o simple para otros tipos
    switch (tipo) {
      // La entidad ya es el partido, así que no hay que resolver nada extra.
      case 'estadisticas-set-propuesta':
      case 'estadisticas-partido-propuesta':
      case 'resultadoPartido':
      // Antes faltaba: sólo el admin global podía aprobar un resultado de set.
      case 'resultadoSet':
      case 'editarPartidoCompetencia':
      case 'editarPartidoVideo':
      case 'estadisticasEquipoPartido':
      case 'estadisticasJugadorSet-lote':
      case 'planilla-equipo-oficializacion':
      case 'estadisticasJugadorPartido': {
        let partidoId = entidadId;

        // El lote agrupa por set: la entidad es el SetPartido, no una fila suelta.
        if (tipo === 'estadisticasJugadorSet-lote') {
          const set = await SetPartido.findById(entidadId).select('partido').lean();
          if (set?.partido) partidoId = set.partido;
        }

        // La entidad es la planilla del equipo; el partido cuelga de ella.
        if (tipo === 'planilla-equipo-oficializacion') {
          const planilla = await PlanillaEquipo.findById(entidadId).select('partido').lean();
          if (planilla?.partido) partidoId = planilla.partido;
        }

        if (tipo === 'estadisticasEquipoPartido') {
          const statEq = await EstadisticasEquipoPartido.findById(entidadId).select('partido').lean();
          if (statEq?.partido) partidoId = statEq.partido;
        }

        if (tipo === 'estadisticasJugadorPartido') {
          const statJug = await EstadisticasJugadorPartido.findById(entidadId).select('jugadorPartido').lean();
          if (statJug?.jugadorPartido) {
            const jp = await JugadorPartido.findById(statJug.jugadorPartido).select('partido').lean();
            if (jp?.partido) partidoId = jp.partido;
          }
        }

        const partido = await Partido.findById(partidoId)
          .populate('competencia', 'administradores creadoPor')
          .populate('administradores', '_id');
        
        if (partido?.competencia) {
          grupos.competencia = extraerIds(partido, ['competencia']);
        } else if (partido) {
          // Amistoso
          const creador = partido.creadoPor?.toString();
          const admins = (partido.administradores || []).map(a => a._id?.toString() || a.toString());
          grupos.partido = [creador, ...admins].filter(Boolean);
        }
        break;
      }
      case 'estadisticasJugadorSet': {
        let partidoId = entidadId;
        const statSet = await EstadisticasJugadorSet.findById(entidadId).select('set').lean();
        if (statSet?.set) {
          const set = await SetPartido.findById(statSet.set).select('partido').lean();
          if (set?.partido) partidoId = set.partido;
        }

        const partido = await Partido.findById(partidoId)
          .populate('competencia', 'administradores creadoPor')
          .populate('administradores', '_id');

        if (partido?.competencia) {
          grupos.competencia = extraerIds(partido, ['competencia']);
        } else if (partido) {
          const creador = partido.creadoPor?.toString();
          const admins = (partido.administradores || []).map(a => a._id?.toString() || a.toString());
          grupos.partido = [creador, ...admins].filter(Boolean);
        }
        break;
      }
      case 'usuario-solicitar-admin-jugador':
      case 'jugador-claim': {
        const id = entidadId || datosPropuestos.jugadorId;
        const jugador = await Jugador.findById(id).select('administradores creadoPor userId').lean();
        // creadoPor puede venir populado (GET /solicitudes-edicion).
        const reclamante = solicitud?.creadoPor?._id ?? solicitud?.creadoPor;
        grupos.jugador = respondenPrimero(tipo, jugador, reclamante);
        if (!grupos.jugador.length || solicitud?.escaladaEn) {
          grupos.global = await getAdminSistemaIds();
        }
        break;
      }
      case 'usuario-solicitar-admin-equipo': {
        const id = entidadId || datosPropuestos.equipoId;
        const equipo = await Equipo.findById(id).select('administradores creadoPor');
        if (equipo) {
          grupos.equipo = extraerIds(equipo);
        }
        if (!grupos.equipo?.length) {
          grupos.global = await getAdminSistemaIds();
        }
        break;
      }
      case 'usuario-solicitar-admin-organizacion': {
        const id = entidadId || datosPropuestos.organizacionId;
        const org = await Organizacion.findById(id).select('administradores creadoPor');
        if (org) {
          grupos.organizacion = extraerIds(org);
        }
        if (!grupos.organizacion?.length) {
          grupos.global = await getAdminSistemaIds();
        }
        break;
      }
      case 'sede-reclamar': {
        // La aprueban quienes ya administran la sede: sus admins y los del dueño actual
        // (organización o equipo). Sin nadie, los admins de Overtime.
        const sede = await Sede.findById(entidadId)
          .select('administradores creadoPor organizacion equipo')
          .populate('organizacion', 'administradores creadoPor')
          .populate('equipo', 'administradores creadoPor');
        if (sede) {
          grupos.sede = toIds([sede.creadoPor, ...(sede.administradores || [])].filter(Boolean));
          if (sede.organizacion) grupos.organizacion = extraerIds(sede.organizacion);
          if (sede.equipo) grupos.equipo = extraerIds(sede.equipo);
        }
        if (!grupos.sede?.length && !grupos.organizacion?.length && !grupos.equipo?.length) {
          grupos.global = await getAdminSistemaIds();
        }
        break;
      }
      // ... otros casos simples se pueden agregar aquí
    }
  }

  // Generar lista plana 'all'
  const allSet = new Set();
  Object.values(grupos).forEach(arr => arr.forEach(id => allSet.add(id)));
  
  return {
    all: Array.from(allSet),
    grupos
  };
}
