// utils/rondas.js
//
// Todos contra todos, repartido en fechas: en cada una, cada equipo juega a lo sumo un partido (con
// cantidad impar, uno queda libre). La «Fecha 2» es de cada competencia; el día en que se juega lo
// decide la jornada, que puede juntar fechas distintas de varias ligas.

const mezclar = (lista) => {
  const xs = [...lista];
  for (let i = xs.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
  return xs;
};

/** `[[local, visitante, fecha], …]` en el orden en que se juegan. Se sortea quién le toca a quién primero. */
export function repartirEnFechas(participantes, sortear = mezclar) {
  const rueda = sortear(participantes);
  if (rueda.length % 2) rueda.push(null); // el que cruza con null queda libre
  const n = rueda.length;
  const cruces = [];
  for (let fecha = 1; fecha < n; fecha += 1) {
    for (let i = 0; i < n / 2; i += 1) {
      const [a, b] = [rueda[i], rueda[n - 1 - i]];
      // El primero queda fijo: alterna por fecha. Los demás, por lugar en la rueda. Así se reparten las localías.
      const invertir = i === 0 ? fecha % 2 === 0 : i % 2 === 1;
      if (a !== null && b !== null) cruces.push(invertir ? [b, a, fecha] : [a, b, fecha]);
    }
    rueda.splice(1, 0, rueda.pop());
  }
  return cruces;
}

export const nombreDeFecha = (numero) => `Fecha ${numero}`;
/** El número en «Fecha 3» o «3ª Fecha», que es como venían las importadas. */
export const numeroDeFecha = (jornada) => {
  const m = /(?:fecha\s*(\d{1,3}))|(?:(\d{1,3})\s*[ªº°]?\s*fecha)/i.exec(jornada ?? '');
  return m ? Number(m[1] ?? m[2]) : null;
};
