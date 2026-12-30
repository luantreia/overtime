// De la más vieja a la más nueva: las apps abren por defecto la última de la lista.
// Una temporada sin fecha de inicio se ubica por cuándo se creó.
const momento = (t) => new Date(t.fechaInicio ?? t.createdAt ?? 0).getTime();

export const ordenarTemporadas = (temporadas) => [...temporadas].sort((a, b) => momento(a) - momento(b));
