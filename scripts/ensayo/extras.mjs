// Lo que se suma cuando el ensayo queda prendido: planteles y partidos de hoy, para tener qué tocar.
const NOMBRES = ['Alex', 'Cris', 'Dani', 'Fran', 'Jo', 'Mar', 'Noa', 'Sam'];
const APELLIDOS = { Osos: 'Oso', Marvin: 'Marv', Halcones: 'Halcón', Lobos: 'Lobo', Pumas: 'Puma', Tigres: 'Tigre' };

export async function sumarExtras({ hacer, registrar, cuentas, lista, equipos, liga, sede }) {
  const desde = new Date(Date.now() - 30 * 86400000).toISOString();
  await registrar('juga', 'Persona que juega');
  for (const [equipo, id] of Object.entries(equipos)) {
    const dt = `dt${equipo}`;
    for (const [i, nombre] of NOMBRES.entries()) {
      const jugador = await hacer(dt, 'POST', '/jugadores', { nombre: `${nombre} ${APELLIDOS[equipo]}`, genero: i % 2 ? 'femenino' : 'masculino', ghostPlayer: true });
      await hacer(dt, 'POST', '/jugador-equipo', { jugadorId: jugador._id, equipoId: id, desde });
    }
  }
  const propia = await hacer('juga', 'POST', '/jugadores', { nombre: 'Persona que juega', genero: 'masculino' });
  await hacer('admin', 'POST', '/jugador-equipo', { jugadorId: propia._id, equipoId: equipos.Osos, desde });

  // Dos partidos para hoy, con cuerpo arbitral: son los que se juegan en la mesa de control.
  const partidos = lista(await hacer(null, 'GET', `/partidos?fase=${liga}&limit=50`));
  const deOsos = partidos.filter((p) => [p.equipoLocal, p.equipoVisitante].some((e) => String(e?._id ?? e) === equipos.Osos)).slice(0, 2);
  for (const [i, p] of deOsos.entries()) {
    await hacer('nora', 'PUT', `/partidos/${p._id}`, { fecha: new Date(Date.now() + (i * 2 + 0.25) * 3600000).toISOString(), fechaConfirmada: true, sede });
  }
  await hacer('nora', 'PUT', '/asignaciones-partido/cuerpo', {
    partidos: deOsos.map((p) => p._id),
    puestos: [['arbitro', 'arbi'], ['arbitro_linea', 'linea'], ['planillero', 'plani']].map(([rol, clave]) => ({ rol, usuarioId: cuentas[clave].uid })),
  });
}
