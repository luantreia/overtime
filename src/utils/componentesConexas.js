// Componentes conexas de un grafo no dirigido, por union-find. Sin dependencias.
// nodos: array de ids. aristas: array de pares [a, b] con ids de nodos.
// Devuelve array de componentes (cada una, array de ids). Aristas con nodos desconocidos se ignoran.
export function componentesConexas(nodos, aristas) {
  const padre = new Map();
  for (const n of nodos) padre.set(n, n);

  const raiz = (x) => {
    let r = x;
    while (padre.get(r) !== r) r = padre.get(r);
    // compresión de caminos
    let c = x;
    while (padre.get(c) !== r) {
      const siguiente = padre.get(c);
      padre.set(c, r);
      c = siguiente;
    }
    return r;
  };

  for (const [a, b] of aristas) {
    if (!padre.has(a) || !padre.has(b)) continue;
    const ra = raiz(a);
    const rb = raiz(b);
    if (ra !== rb) padre.set(ra, rb);
  }

  const grupos = new Map();
  for (const n of nodos) {
    const r = raiz(n);
    if (!grupos.has(r)) grupos.set(r, []);
    grupos.get(r).push(n);
  }
  return [...grupos.values()];
}
