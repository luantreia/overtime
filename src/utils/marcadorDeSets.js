// Marcador que resulta de los sets: Cloth da 2 al ganador y 1 a cada uno si empatan; Foam da 1.
export function marcadorDeSets(sets, modalidad) {
  const total = { local: 0, visitante: 0 };
  const puntos = modalidad === 'Cloth' ? 2 : modalidad === 'Foam' ? 1 : 0;
  for (const { estadoSet, ganadorSet } of sets) {
    if (estadoSet !== 'finalizado') continue;
    if (ganadorSet === 'local' || ganadorSet === 'visitante') total[ganadorSet] += puntos;
    else if (ganadorSet === 'empate' && modalidad === 'Cloth') {
      total.local += 1;
      total.visitante += 1;
    }
  }
  return total;
}
