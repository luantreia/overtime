// Puntaje de similitud entre dos nombres, 0..1, con Jaro-Winkler sobre texto normalizado.
// Normaliza: minúsculas, sin acentos, espacios colapsados. Implementación propia, sin dependencias.

export function normalizarParaComparar(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function jaro(a, b) {
  if (a === b) return 1;
  const la = a.length;
  const lb = b.length;
  if (la === 0 || lb === 0) return 0;
  const rango = Math.max(0, Math.floor(Math.max(la, lb) / 2) - 1);
  const emparejadoA = new Array(la).fill(false);
  const emparejadoB = new Array(lb).fill(false);
  let coincidencias = 0;

  for (let i = 0; i < la; i++) {
    const desde = Math.max(0, i - rango);
    const hasta = Math.min(i + rango + 1, lb);
    for (let j = desde; j < hasta; j++) {
      if (emparejadoB[j] || a[i] !== b[j]) continue;
      emparejadoA[i] = true;
      emparejadoB[j] = true;
      coincidencias++;
      break;
    }
  }
  if (coincidencias === 0) return 0;

  let transposiciones = 0;
  let j = 0;
  for (let i = 0; i < la; i++) {
    if (!emparejadoA[i]) continue;
    while (!emparejadoB[j]) j++;
    if (a[i] !== b[j]) transposiciones++;
    j++;
  }
  transposiciones /= 2;

  return (coincidencias / la + coincidencias / lb + (coincidencias - transposiciones) / coincidencias) / 3;
}

export function puntuarCoincidencia(a, b) {
  const x = normalizarParaComparar(a);
  const y = normalizarParaComparar(b);
  const j = jaro(x, y);
  // Bonus de prefijo (Winkler), hasta 4 caracteres.
  let prefijo = 0;
  while (prefijo < Math.min(4, x.length, y.length) && x[prefijo] === y[prefijo]) prefijo++;
  return j + prefijo * 0.1 * (1 - j);
}
