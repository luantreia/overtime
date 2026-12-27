import { baseUrlApp, urlVerificarEmail } from '../../src/services/mailService.js';

describe('baseUrlApp: a qué app vuelven los links de los mails', () => {
  const previo = process.env.CLIENT_ORIGIN;
  beforeEach(() => { process.env.CLIENT_ORIGIN = 'https://overtime-dt.vercel.app,https://otra.app'; });
  afterAll(() => { process.env.CLIENT_ORIGIN = previo; });

  test('usa la app que hizo el pedido si está en la allowlist', () => {
    expect(baseUrlApp('https://overtime-manager.vercel.app')).toBe('https://overtime-manager.vercel.app');
    expect(baseUrlApp('http://localhost:3004/')).toBe('http://localhost:3004');
  });

  test('acepta el dominio propio y sus subdominios, pero no imitaciones', () => {
    expect(baseUrlApp('https://overtimedodgeball.com')).toBe('https://overtimedodgeball.com');
    expect(baseUrlApp('https://manager.overtimedodgeball.com')).toBe('https://manager.overtimedodgeball.com');
    expect(baseUrlApp('https://overtimedodgeball.com.evil.com')).toBe('https://overtime-dt.vercel.app');
    expect(baseUrlApp('https://otra.overtimedodgeball.com')).toBe('https://overtime-dt.vercel.app');
  });

  test('un origen ajeno no puede desviar el link', () => {
    expect(baseUrlApp('https://evil.com')).toBe('https://overtime-dt.vercel.app');
  });

  test('sin origen ni CLIENT_ORIGIN usa la app de DT, no localhost', () => {
    delete process.env.CLIENT_ORIGIN;
    expect(baseUrlApp(undefined)).toBe('https://dt.overtimedodgeball.com');
  });

  test('el backend no es destino válido y sin origen cae en CLIENT_ORIGIN', () => {
    expect(baseUrlApp('https://overtime-ddyl.onrender.com')).toBe('https://overtime-dt.vercel.app');
    expect(baseUrlApp(undefined)).toBe('https://overtime-dt.vercel.app');
  });
});

describe('urlVerificarEmail: dónde se confirma el email', () => {
  test('siempre en Public, sea cual sea la app donde se creó la cuenta', () => {
    const esperado = 'https://overtimedodgeball.com/verificar-email/abc';
    expect(urlVerificarEmail('abc', 'https://manager.overtimedodgeball.com')).toBe(esperado);
    expect(urlVerificarEmail('abc', 'https://evil.com')).toBe(esperado);
    expect(urlVerificarEmail('abc', undefined)).toBe(esperado);
  });

  test('en desarrollo respeta el localhost', () => {
    expect(urlVerificarEmail('abc', 'http://localhost:3000')).toBe('http://localhost:3000/verificar-email/abc');
  });
});
