import { readFileSync } from 'node:fs';
import { tiposSolicitudMeta } from '../../src/config/solicitudesMeta.js';

// Cada tipo de solicitud registrado en la meta tiene que tener una rama de aplicación en
// solicitudEdicion.js, o estar marcado explícitamente: `informativa` (aprobar = "recibido", no
// aplica nada a propósito) o `sinAplicacion` (no se puede crear ni aprobar).
// Antes había 6 tipos que se aprobaban sin efecto y nadie lo notaba (auditoría 2026-12-20 #14).
const fuente = readFileSync(new URL('../../src/routes/solicitudEdicion.js', import.meta.url), 'utf8');
const ramas = new Set([...fuente.matchAll(/solicitud\.tipo === '([^']+)'/g)].map((m) => m[1]));

describe('tipos de solicitud: todos tienen cómo aplicarse', () => {
  test.each(Object.keys(tiposSolicitudMeta))('%s', (tipo) => {
    const meta = tiposSolicitudMeta[tipo];
    const marcado = meta.informativa || meta.sinAplicacion;
    expect(marcado || ramas.has(tipo)).toBe(true);
  });

  test('un tipo no puede ser informativo y sin aplicación a la vez', () => {
    for (const [tipo, meta] of Object.entries(tiposSolicitudMeta)) {
      expect([tipo, !!(meta.informativa && meta.sinAplicacion)]).toEqual([tipo, false]);
    }
  });
});
