import { baseDesdeNombre, tagValido, generarTagLibre, normalizarTag } from '../../src/utils/tagJugador.js';

describe('baseDesdeNombre', () => {
  test('saca acentos, pasa a minúsculas y une palabras con punto', () => {
    expect(baseDesdeNombre('Sofía González')).toBe('sofia.gonzalez');
  });
  test('quita caracteres no permitidos y puntos repetidos', () => {
    expect(baseDesdeNombre('  Juan   Pérez!!  ')).toBe('juan.perez');
  });
  test('nombre vacío usa el respaldo', () => {
    expect(baseDesdeNombre('   ')).toBe('jugador');
  });
  test('nombre muy corto se completa para llegar a 3 caracteres', () => {
    expect(baseDesdeNombre('Al').length).toBeGreaterThanOrEqual(3);
  });
  test('nunca supera 22 caracteres en la base (deja lugar al sufijo numérico)', () => {
    const base = baseDesdeNombre('Maximiliano Alejandro Fernández de la Torre');
    expect(base.length).toBeLessThanOrEqual(22);
    expect(tagValido(base)).toBe(true);
  });
});

describe('tagValido', () => {
  test.each([
    ['sofia.gonzalez', true],
    ['sofia.gonzalez2', true],
    ['dt_norte', true],
    ['abc', true],
    ['ab', false],
    ['a'.repeat(25), false],
    ['Sofia', false],
    ['sofia gonzalez', false],
    ['.sofia', false],
    ['sofia.', false],
    ['sofia..gon', false],
    ['sofia-gon', false],
  ])('"%s" → %s', (tag, esperado) => {
    expect(tagValido(tag)).toBe(esperado);
  });
});

describe('generarTagLibre', () => {
  test('usa la base si está libre', async () => {
    expect(await generarTagLibre('Sofía González', async () => false)).toBe('sofia.gonzalez');
  });
  test('agrega número si la base está tomada', async () => {
    const tomados = new Set(['sofia.gonzalez', 'sofia.gonzalez2']);
    expect(await generarTagLibre('Sofía González', async (t) => tomados.has(t))).toBe('sofia.gonzalez3');
  });
  test('el tag generado con sufijo sigue siendo válido', async () => {
    const tomados = new Set(['maximiliano.alejandro.fernandez.de.la']);
    const tag = await generarTagLibre('Maximiliano Alejandro Fernández de la Torre', async (t) => tomados.has(t));
    expect(tagValido(tag)).toBe(true);
  });
});

describe('normalizarTag', () => {
  test('recorta y pasa a minúsculas', () => {
    expect(normalizarTag('  Sofia.G ')).toBe('sofia.g');
  });
});

describe('recorte sin partir palabras', () => {
  test('no corta a mitad de palabra', () => {
    expect(baseDesdeNombre('Mathias Lopez Acosta')).toBe('mathias.lopez.acosta');
  });
  test('corta en el último punto que entra', () => {
    expect(baseDesdeNombre('Juan Bautista Muñoz')).toBe('juan.bautista.munoz');
    expect(baseDesdeNombre('Andrómeda Zoe Modrego')).toBe('andromeda.zoe.modrego');
  });
  test('una sola palabra muy larga se corta a la fuerza', () => {
    const base = baseDesdeNombre('Maximilianoalejandrofernandezdelatorre');
    expect(base.length).toBe(22);
    expect(tagValido(base)).toBe(true);
  });
});
