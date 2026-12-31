// utils/fixtureGenerator.js
import { nombreDeFecha, repartirEnFechas } from './rondas.js';

export const generarRoundRobinPorDivision = (participacionesFase, datosPartidoBase) => {
  const partidos = [];

  // Map para obtener equipos de las participaciones
  const participacionEquiposMap = {};

  participacionesFase.forEach((pf) => {
    participacionEquiposMap[pf._id.toString()] =
      pf.participacionTemporada?.equipo?._id || null;
  });

  const divisiones = participacionesFase.reduce((acc, pf) => {
    const division = pf.division || 'sin_division';
    if (!acc[division]) acc[division] = [];
    acc[division].push(pf);
    return acc;
  }, {});

  for (const [division, equipos] of Object.entries(divisiones)) {
    // Sin equipo no hay partido.
    const conEquipo = equipos.filter((pf) => participacionEquiposMap[pf._id.toString()]);
    for (const [local, visitante, fecha] of repartirEnFechas(conEquipo)) {
      partidos.push({
        ...datosPartidoBase,
        participacionFaseLocal: local._id,
        participacionFaseVisitante: visitante._id,
        equipoLocal: participacionEquiposMap[local._id.toString()],
        equipoVisitante: participacionEquiposMap[visitante._id.toString()],
        fecha: datosPartidoBase.fecha || new Date(), // asigna fecha, si no está usa hoy
        jornada: nombreDeFecha(fecha),
        division,
      });
    }
  }

  return partidos;
};

