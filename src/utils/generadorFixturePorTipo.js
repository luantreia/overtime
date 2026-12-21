// utils/generadorFixturePorTipo.js
import { generarRoundRobinPorDivision } from './fixtureGenerator.js';
import { generarRoundRobinPorGrupo } from './generarPorGrupo.js';
import { generarEliminatoriaDirecta } from './generarEliminatoria.js';

// Error de dominio: el tipo de fase existe en el schema pero no tiene generador.
// Lo distingue el controlador para responder 422 en vez de 500.
export class TipoFaseNoSoportadoError extends Error {
  constructor(tipo) {
    super(`Tipo de fase no soportado para generar fixture: ${tipo}`);
    this.name = 'TipoFaseNoSoportadoError';
    this.status = 422;
    this.codigo = 'TIPO_FASE_NO_SOPORTADO';
    this.tipo = tipo;
  }
}

export const generarFixturePorTipo = (fase, participaciones, datosBase) => {
  switch (fase.tipo) {
    case 'grupo': // Corregido: 'grupo' en singular según el modelo
    case 'grupos': // Mantenemos plural por compatibilidad si hay datos viejos
      return generarRoundRobinPorGrupo(participaciones, datosBase, fase);
    case 'liga':
      return generarRoundRobinPorDivision(participaciones, datosBase, fase);
    case 'playoff':
      return generarEliminatoriaDirecta(participaciones, datosBase, fase);
    default:
      // 'promocion' y 'otro' aún no tienen generador (sin reglas definidas).
      throw new TipoFaseNoSoportadoError(fase.tipo);
  }
};
