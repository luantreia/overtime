import ParticipacionFase from '../models/Equipo/ParticipacionFase.js';
import Fase from '../models/Competencia/Fase.js';
import Partido from '../models/Partido/Partido.js';
import { coronarPorTabla } from './campeonService.js';

/**
 * Servicio para gestionar las tablas de posiciones y progresiones de las competencias.
 */
export const StandingsService = {
  
  /**
   * Calcula y ordena la tabla de posiciones de una fase.
   * Aplica criterios de desempate configurados en la fase.
   */
  async calculateStandings(faseId) {
    const fase = await Fase.findById(faseId).lean();
    if (!fase) throw new Error('Fase no encontrada');

    const participaciones = await ParticipacionFase.find({ fase: faseId })
      .populate('participacionTemporada')
      .lean();

    const config = fase.configuracion || {};
    // Normalizar criterios a mayúsculas para evitar errores de configuración.
    // Ojo: criteriosDesempate es un array de Mongoose, su default es [] (no undefined) —
    // "[] || default" nunca cae al default porque [] es truthy. Hay que chequear length.
    const criteriosConfigurados = config.criteriosDesempate;
    const criterios = (criteriosConfigurados && criteriosConfigurados.length > 0
      ? criteriosConfigurados
      : ['PUNTOS', 'DIF_SETS', 'CARA_A_CARA', 'DIF_PUNTOS']
    ).map(c => c.toUpperCase());

    // Obtener todos los partidos para el desempate "cara a cara"
    const partidos = await Partido.find({ fase: faseId, estado: 'finalizado' }).lean();

    // Función para procesar y ordenar un grupo de participaciones
    const ordenarGrupo = (lista) => {
      return [...lista].sort((a, b) => {
        for (const criterio of criterios) {
          if (criterio === 'PUNTOS') {
            const ptsA = Number(a.puntos || 0);
            const ptsB = Number(b.puntos || 0);
            if (ptsB !== ptsA) return ptsB - ptsA;
          }
          if (criterio === 'DIF_SETS') {
            const difA = Number(a.statsSets?.diferencia || 0);
            const difB = Number(b.statsSets?.diferencia || 0);
            if (difB !== difA) return difB - difA;
          }
          if (criterio === 'DIF_PUNTOS') {
            const difPA = Number(a.diferenciaPuntos || 0);
            const difPB = Number(b.diferenciaPuntos || 0);
            if (difPB !== difPA) return difPB - difPA;
          }
          if (criterio === 'CARA_A_CARA') {
            const resultado = this._compareHeadToHead(a, b, partidos);
            if (resultado !== 0) return resultado;
          }
          if (criterio === 'SETS_FAVOR') {
            const favorA = Number(a.statsSets?.ganados || 0);
            const favorB = Number(b.statsSets?.ganados || 0);
            if (favorB !== favorA) return favorB - favorA;
          }
        }
        return 0;
      });
    };

    let sorted = [];

    // Si la fase es de tipo 'grupo', ordenamos CADA GRUPO INDEPENDIENTEMENTE
    if (fase.tipo === 'grupo') {
      const grupos = {};
      participaciones.forEach(p => {
        const g = p.grupo || 'General';
        if (!grupos[g]) grupos[g] = [];
        grupos[g].push(p);
      });

      // Ordenamos cada grupo y concatenamos
      Object.keys(grupos).sort().forEach(g => {
        const sortedGrupo = ordenarGrupo(grupos[g]);
        // Asignamos posición relativa dentro del grupo para guardar
        sortedGrupo.forEach((p, idx) => {
          p.posicionRelativa = idx + 1;
        });
        sorted = sorted.concat(sortedGrupo);
      });
    } else if (fase.tipo === 'liga' && participaciones.some(p => p.division)) {
      // Ligas con División A/B (ascenso/descenso): mismo criterio que 'grupo' pero por 'division'
      const divisiones = {};
      participaciones.forEach(p => {
        const d = p.division || 'General';
        if (!divisiones[d]) divisiones[d] = [];
        divisiones[d].push(p);
      });

      Object.keys(divisiones).sort().forEach(d => {
        const sortedDivision = ordenarGrupo(divisiones[d]);
        sortedDivision.forEach((p, idx) => {
          p.posicionRelativa = idx + 1;
        });
        sorted = sorted.concat(sortedDivision);
      });
    } else {
      sorted = ordenarGrupo(participaciones);
    }

    // Actualizar posiciones en la base de datos
    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[i];
      const pos = p.posicionRelativa || (i + 1);
      const id = p._id;
      
      const updateData = { posicion: pos };
      
      // Aplicar reglas de clasificado/eliminado basadas en 'progresion'
      if (config.progresion) {
        const { clasificanDirecto } = config.progresion;
        if (clasificanDirecto && pos <= clasificanDirecto) {
          updateData.clasificado = true;
          updateData.eliminado = false;
        } else {
          updateData.clasificado = false;
        }
      }

      await ParticipacionFase.findByIdAndUpdate(id, updateData);
      // Actualizamos el objeto local para que processProgression lo use bien
      p.posicion = pos;
    }

    return sorted;
  },

  /**
   * Compara dos equipos basándose en sus enfrentamientos directos.
   */
  _compareHeadToHead(a, b, partidos) {
    const getEquipoId = (p) => {
      // Intentar obtener el ID del equipo desde diferentes estructuras posibles
      if (!p) return null;
      if (p.participacionTemporada?.equipo?._id) return p.participacionTemporada.equipo._id.toString();
      if (p.participacionTemporada?.equipo) return p.participacionTemporada.equipo.toString();
      if (p.equipo?._id) return p.equipo._id.toString();
      if (p.equipo) return p.equipo.toString();
      return null;
    };

    const idA = getEquipoId(a);
    const idB = getEquipoId(b);

    if (!idA || !idB) return 0;

    const enfrentamientos = partidos.filter(p => {
      const loc = p.equipoLocal?.toString();
      const vis = p.equipoVisitante?.toString();
      return (loc === idA && vis === idB) || (loc === idB && vis === idA);
    });

    if (enfrentamientos.length === 0) return 0;

    let puntosA = 0;
    let puntosB = 0;

    enfrentamientos.forEach(p => {
      const isALocal = p.equipoLocal?.toString() === idA;
      const marcA = Number(isALocal ? p.marcadorLocal : p.marcadorVisitante) || 0;
      const marcB = Number(isALocal ? p.marcadorVisitante : p.marcadorLocal) || 0;

      if (marcA > marcB) puntosA += 3;
      else if (marcB > marcA) puntosB += 3;
      else { puntosA += 1; puntosB += 1; }
    });

    return puntosB - puntosA;
  },

  /**
   * Procesa el paso de equipos a la siguiente fase.
   * Útil para Copas, Playoffs y ascensos.
   */
  async processProgression(faseId) {
    const fase = await Fase.findById(faseId);
    if (!fase) throw new Error('Fase no encontrada');

    const config = fase.configuracion || {};
    const { progresion } = config;
    if (!progresion) return { mensaje: 'No hay configuración de progresión' };

    // Calculamos standings finales
    const standings = await this.calculateStandings(faseId);

    const resultados = { ganadores: 0, perdedores: 0, errores: [] };

    // 1. Procesar Ganadores (Clasificados directos)
    if (progresion.destinoGanadores && progresion.clasificanDirecto > 0) {
      const ganadores = standings.filter(p => p.posicion <= progresion.clasificanDirecto);
      
      // Obtener semillas ya ocupadas en el destino para no sobreescribir invitados
      const ocupados = await ParticipacionFase.find({ fase: progresion.destinoGanadores, seed: { $ne: null } }).select('seed').lean();
      const seedsOcupados = ocupados.map(o => o.seed);

      for (const p of ganadores) {
        try {
          const ptId = p.participacionTemporada?._id || p.participacionTemporada;
          if (!ptId) continue;

          // Verificar si ya existe en la fase destino
          const existe = await ParticipacionFase.findOne({ 
            participacionTemporada: ptId, 
            fase: progresion.destinoGanadores 
          });

          if (!existe) {
            let seed = null;
            if (progresion.estrategiaSembrado === 'posicion_directa') {
              // Si es por grupos, el seed es Posicion + Offset por Grupo
              // Ej: Pos 1 Grupo A = Seed 1, Pos 1 Grupo B = Seed 2...
              if (fase.tipo === 'grupo') {
                const gruposOrdenados = [...new Set(standings.map(s => s.grupo || 'General'))].sort();
                const indexGrupo = gruposOrdenados.indexOf(p.grupo || 'General');
                seed = (p.posicion - 1) * gruposOrdenados.length + (indexGrupo + 1);
              } else {
                seed = p.posicion;
              }

              // Si la semilla está ocupada por un invitado, buscamos la siguiente libre
              while (seedsOcupados.includes(seed)) {
                seed++;
              }
            }

            await ParticipacionFase.create({
              participacionTemporada: ptId,
              fase: progresion.destinoGanadores,
              seed: seed
            });
            seedsOcupados.push(seed);
            resultados.ganadores++;
          }
        } catch (err) {
          resultados.errores.push(`Error con ganador ${p._id}: ${err.message}`);
        }
      }
    }

    // 2. Procesar Perdedores (Aquellos que no clasificaron directo, ej. a Copa de Plata)
    if (progresion.destinoPerdedores && progresion.clasificanDirecto > 0) {
      const perdedores = standings.filter(p => p.posicion > progresion.clasificanDirecto);

      for (const p of perdedores) {
        try {
          const ptId = p.participacionTemporada?._id || p.participacionTemporada;
          if (!ptId) continue;

          const existe = await ParticipacionFase.findOne({ 
            participacionTemporada: ptId, 
            fase: progresion.destinoPerdedores 
          });

          if (!existe) {
            await ParticipacionFase.create({
              participacionTemporada: ptId,
              fase: progresion.destinoPerdedores
            });
            resultados.perdedores++;
          }
        } catch (err) {
          resultados.errores.push(`Error con perdedor ${p._id}: ${err.message}`);
        }
      }
    }

    // Marcar fase como finalizada
    fase.estado = 'finalizada';
    await fase.save();

    const partidos = await Partido.find({ fase: faseId, estado: 'finalizado' }).lean();
    resultados.campeon = await coronarPorTabla(fase, standings, (a, b) =>
      ['puntos', 'diferenciaPuntos'].every((c) => (a[c] || 0) === (b[c] || 0))
      && (a.statsSets?.diferencia || 0) === (b.statsSets?.diferencia || 0) && this._compareHeadToHead(a, b, partidos) === 0);

    console.log(`[PROGRESION] Fase ${faseId} finalizada. Ganadores: ${resultados.ganadores}, Perdedores: ${resultados.perdedores}`);
    return resultados;
  },

  /**
   * Sugiere (sin escribir nada) con qué división debería seguir cada equipo después de
   * jugarse una fase de Promoción/Relegación puntual. Sirve tanto para la promoción de
   * mitad de año (post-Apertura, define división para la Clausura) como para la de fin
   * de año (post-Clausura, define división para el Apertura del año siguiente) — no
   * asume cuál de las dos es, la deduce ubicando la fase de liga inmediatamente anterior
   * por 'orden' dentro de la misma Temporada.
   *
   * Asume que cada cupo de Promoción/Relegación se define a partido único (no ida y
   * vuelta). Si en el futuro hay series de 2 partidos por el mismo cupo, se queda con
   * el resultado del último partido finalizado procesado para ese par de equipos.
   */
  async sugerirDivisionesPostPromocion(fasePromocionId) {
    const fasePromocion = await Fase.findById(fasePromocionId).lean();
    if (!fasePromocion) throw new Error('Fase de Promoción/Relegación no encontrada');

    const fasesDeLaTemporada = await Fase.find({ temporada: fasePromocion.temporada }).sort('orden').lean();
    const faseBase = [...fasesDeLaTemporada]
      .filter(f => f.orden < fasePromocion.orden)
      .sort((a, b) => b.orden - a.orden)[0];
    if (!faseBase) throw new Error('No se encontró la fase base (liga) anterior a la Promoción/Relegación');

    // Punto de partida: división actual de cada equipo en la fase base
    const participacionesBase = await ParticipacionFase.find({ fase: faseBase._id })
      .populate({ path: 'participacionTemporada', populate: { path: 'equipo', select: 'nombre' } })
      .lean();

    const sugerencias = new Map(); // equipoId -> { equipoId, equipoNombre, divisionActual, divisionSugerida, motivo }
    for (const pf of participacionesBase) {
      const equipo = pf.participacionTemporada?.equipo;
      if (!equipo) continue;
      sugerencias.set(equipo._id.toString(), {
        equipoId: equipo._id,
        equipoNombre: equipo.nombre,
        faseBase: faseBase.nombre,
        divisionActual: pf.division || null,
        divisionSugerida: pf.division || null,
        motivo: 'se mantiene',
      });
    }

    // Resultado real de la Promoción/Relegación invierte el default para esos equipos
    const partidosPromocion = await Partido.find({ fase: fasePromocion._id, estado: 'finalizado' }).lean();
    for (const p of partidosPromocion) {
      if (!p.equipoLocal || !p.equipoVisitante) continue;
      const ganadorId = p.marcadorLocal === p.marcadorVisitante
        ? null // empate: no hay ascenso/descenso claro, se deja como estaba
        : (p.marcadorLocal > p.marcadorVisitante ? p.equipoLocal : p.equipoVisitante).toString();
      const perdedorId = p.marcadorLocal === p.marcadorVisitante
        ? null
        : (p.marcadorLocal > p.marcadorVisitante ? p.equipoVisitante : p.equipoLocal).toString();

      if (ganadorId && sugerencias.has(ganadorId)) {
        const s = sugerencias.get(ganadorId);
        s.divisionSugerida = 'A';
        s.motivo = s.divisionActual === 'A' ? 'se mantiene en A' : 'asciende por Promoción/Relegación';
      }
      if (perdedorId && sugerencias.has(perdedorId)) {
        const s = sugerencias.get(perdedorId);
        s.divisionSugerida = 'B';
        s.motivo = s.divisionActual === 'B' ? 'se mantiene en B' : 'desciende por Promoción/Relegación';
      }
    }

    return [...sugerencias.values()];
  }
};
