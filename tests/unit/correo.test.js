import { describe, test, expect, jest } from '@jest/globals';
import { crearAdaptadorConsola } from '../../src/services/correo/adaptadores/consola.js';
import { crearAdaptadorNoop } from '../../src/services/correo/adaptadores/noop.js';
import { seleccionarAdaptador, ADAPTADORES } from '../../src/services/correo/seleccion.js';

const mensaje = { para: 'dt@example.com', asunto: 'Hola', html: '<p>Hola</p>', texto: 'Hola' };
const loggerFalso = () => ({ info: jest.fn(), error: jest.fn(), warn: jest.fn() });

describe('adaptador consola', () => {
  test('escribe el correo en el logger y no marca enviado', async () => {
    const logger = loggerFalso();
    const adaptador = crearAdaptadorConsola({ logger });
    const r = await adaptador.enviar(mensaje);

    expect(r).toEqual({ enviado: false, adaptador: 'consola' });
    expect(logger.info).toHaveBeenCalledTimes(1);
    const registro = logger.info.mock.calls[0][0];
    expect(registro.para).toBe('dt@example.com');
    expect(registro.asunto).toBe('Hola');
    expect(registro.texto).toBeUndefined(); // el cuerpo puede traer tokens: no se loguea
    expect(registro.htmlBytes).toBe(Buffer.byteLength('<p>Hola</p>', 'utf8'));
  });

  test('no loguea el html completo (puede contener enlaces con tokens)', async () => {
    const logger = loggerFalso();
    await crearAdaptadorConsola({ logger }).enviar({ ...mensaje, html: '<a href="x?token=SECRETO">' });
    expect(JSON.stringify(logger.info.mock.calls[0][0])).not.toContain('SECRETO');
  });
});

describe('adaptador noop', () => {
  test('descarta el correo: no escribe en ningún lado y devuelve no enviado', async () => {
    const logger = loggerFalso();
    const r = await crearAdaptadorNoop({ logger }).enviar(mensaje);
    expect(r).toEqual({ enviado: false, adaptador: 'noop' });
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });
});

describe('seleccionarAdaptador (CORREO_PROVEEDOR)', () => {
  test('sin valor (undefined o vacío) usa consola', () => {
    expect(seleccionarAdaptador(undefined, { logger: loggerFalso() }).nombre).toBe('consola');
    expect(seleccionarAdaptador('', { logger: loggerFalso() }).nombre).toBe('consola');
  });

  test('"noop" devuelve el adaptador noop, sin distinguir mayúsculas ni espacios', () => {
    expect(seleccionarAdaptador('noop').nombre).toBe('noop');
    expect(seleccionarAdaptador(' NOOP ').nombre).toBe('noop');
  });

  test('un proveedor desconocido falla en voz alta (no cae en silencio)', () => {
    expect(() => seleccionarAdaptador('resend-inexistente')).toThrow(/CORREO_PROVEEDOR desconocido/);
  });

  test('no acepta nombres heredados de Object.prototype', () => {
    expect(() => seleccionarAdaptador('constructor')).toThrow();
    expect(() => seleccionarAdaptador('__proto__')).toThrow();
  });

  test('todos los adaptadores registrados cumplen la interfaz enviar()', () => {
    for (const nombre of Object.keys(ADAPTADORES)) {
      const a = seleccionarAdaptador(nombre, { logger: loggerFalso() });
      expect(a.nombre).toBe(nombre);
      expect(typeof a.enviar).toBe('function');
    }
  });
});
