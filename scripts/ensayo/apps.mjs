// Las seis apps en esta computadora, con el servidor de ensayo y su liga inventada, para usarlas y
// romper lo que haga falta. Al cerrar la ventana se borra todo.
//
//   npm run pruebas
//
// Ninguna puede llegar a los datos reales: además de compilarse apuntando al ensayo, cada página
// sale con una regla (Content-Security-Policy) que hace que el navegador frene cualquier otro pedido.
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API = 'http://localhost:5055';
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const salida = path.join(raiz, '.pruebas');
const url = (puerto) => `http://localhost:${puerto}`;
const APPS = [
  { repo: 'Overtime-Public', nombre: 'Public', puerto: 4191, para: 'La página que ve todo el mundo', cuentas: ['sin cuenta', 'juga'] },
  { repo: 'Overtime-Organizaciones', nombre: 'Organizaciones', puerto: 4192, para: 'Quien organiza la liga', cuentas: ['nora', 'fede', 'dtLobos (anfitriona)'] },
  { repo: 'dodgeballmanager', nombre: 'DT', puerto: 4193, para: 'Quien dirige un equipo', cuentas: ['dtOsos', 'dtMarvin', 'dtHalcones', 'dtLobos', 'dtPumas', 'dtTigres'] },
  { repo: 'Overtime-Manager', nombre: 'Manager', puerto: 4194, para: 'Quien juega', cuentas: ['juga', 'arbi'] },
  { repo: 'Overtime-Partido', nombre: 'Partido', puerto: 4195, para: 'Mesa de control', cuentas: ['arbi', 'plani', 'nora'] },
  { repo: 'Overtime-Admin', nombre: 'Admin', puerto: 4196, para: 'Administración de la plataforma', cuentas: ['admin'] },
];
const de = (nombre) => url(APPS.find((a) => a.nombre === nombre).puerto);
const VARIABLES = {
  REACT_APP_API_URL: `${API}/api`, REACT_APP_API_BASE: `${API}/api`, REACT_APP_SOCKET_URL: API,
  REACT_APP_PUBLIC_URL: de('Public'), REACT_APP_ORGANIZACIONES_URL: de('Organizaciones'), REACT_APP_DT_URL: de('DT'),
  REACT_APP_MANAGER_URL: de('Manager'), REACT_APP_PARTIDO_URL: de('Partido'), REACT_APP_SENTRY_DSN: '', REACT_APP_ENABLE_GPT: 'false',
  GENERATE_SOURCEMAP: 'false', DISABLE_ESLINT_PLUGIN: 'true', BROWSER: 'none',
};
// Los enlaces escritos a mano hacia el sitio real también se quedan en el ensayo.
const REEMPLAZOS = [
  ['https://organizaciones.overtimedodgeball.com', de('Organizaciones')], ['https://dt.overtimedodgeball.com', de('DT')],
  ['https://manager.overtimedodgeball.com', de('Manager')], ['https://partido.overtimedodgeball.com', de('Partido')],
  ['https://overtimedodgeball.com', de('Public')], ['https://overtime-ddyl.onrender.com', API],
];
const REGLA = `connect-src 'self' ${API} ws://localhost:5055 blob: data:; form-action 'self'`;
const CARTEL = '<div style="position:fixed;top:0;right:0;z-index:2147483647;pointer-events:none;background:#b45309;color:#fff;font:600 9px/11px system-ui;padding:0 6px;border-radius:0 0 0 6px">PRUEBAS</div>';
const TIPOS = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

const ultimoCambio = (ruta) => {
  if (!existsSync(ruta)) return 0;
  const s = statSync(ruta);
  return s.isDirectory() ? Math.max(s.mtimeMs, ...readdirSync(ruta).map((f) => ultimoCambio(path.join(ruta, f)))) : s.mtimeMs;
};
function compilar({ repo, nombre }) {
  const app = path.join(raiz, repo);
  const destino = path.join(salida, repo);
  const marca = path.join(salida, `${repo}.listo`);
  const version = `${Math.max(...['src', 'public', 'package.json', 'tailwind.config.js'].map((f) => ultimoCambio(path.join(app, f))))} ${JSON.stringify(VARIABLES)}`;
  if (existsSync(marca) && readFileSync(marca, 'utf8') === version) return Promise.resolve();
  console.log(`  preparando ${nombre}…`);
  return new Promise((ok, mal) => {
    const p = spawn(process.execPath, [path.join(app, 'node_modules/react-scripts/bin/react-scripts.js'), 'build'], {
      cwd: app, env: { ...process.env, ...VARIABLES, BUILD_PATH: destino }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let texto = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { texto += d; });
    p.on('exit', (codigo) => {
      if (codigo) return mal(new Error(`${nombre} no compiló:\n${texto.slice(-1500)}`));
      writeFileSync(marca, version);
      return ok();
    });
  });
}

const cambiar = (texto) => REEMPLAZOS.reduce((t, [a, b]) => t.replaceAll(a, b), texto);
const escuchar = (servidor, puerto) => new Promise((ok, mal) => { servidor.once('error', mal); servidor.listen(puerto, 'localhost', ok); });
function servir({ repo, puerto }) {
  const carpeta = path.join(salida, repo);
  return escuchar(http.createServer((req, res) => {
    let archivo = path.join(carpeta, decodeURIComponent(req.url.split('?')[0]));
    if (!archivo.startsWith(carpeta) || !existsSync(archivo) || statSync(archivo).isDirectory()) archivo = path.join(carpeta, 'index.html');
    const ext = path.extname(archivo);
    res.setHeader('Content-Type', TIPOS[ext] ?? 'application/octet-stream');
    res.setHeader('Content-Security-Policy', REGLA);
    res.setHeader('Cache-Control', 'no-store');
    if (ext === '.html') return res.end(cambiar(readFileSync(archivo, 'utf8')).replace('</body>', `${CARTEL}</body>`).replace('<title>', '<title>PRUEBAS · '));
    if (ext === '.js') return res.end(cambiar(readFileSync(archivo, 'utf8')));
    return createReadStream(archivo).pipe(res);
  }), puerto);
}
const portada = () => `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Overtime · Pruebas</title>
<style>body{font:16px/1.5 system-ui;max-width:820px;margin:0 auto;padding:24px;color:#0f172a}ul{list-style:none;padding:0;display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}li{border:1px solid #cbd5e1;border-radius:12px;padding:16px}a{font-weight:700;font-size:18px;color:#1d4ed8}p{margin:4px 0}code{background:#f1f5f9;padding:1px 6px;border-radius:4px}</style>
<h1>Overtime, para probar</h1><p>Todo es inventado y vive en esta computadora: se puede romper sin miedo. Al apagarlo se borra.</p>
<p>El email de cada cuenta es <code>nombre@ensayo.test</code> y la contraseña es siempre <code>Ensayo-1234</code>.</p>
<ul>${APPS.map((a) => `<li><a href="${url(a.puerto)}" target="_blank" rel="noreferrer">${a.nombre}</a><p>${a.para}</p><p>${a.cuentas.map((c) => `<code>${c}</code>`).join(' ')}</p></li>`).join('')}</ul></html>`;

mkdirSync(salida, { recursive: true });
console.log('Preparando las apps (la primera vez tarda unos minutos)');
const cola = [...APPS];
await Promise.all([1, 2].map(async () => { for (let a = cola.shift(); a; a = cola.shift()) await compilar(a); }));
await Promise.all(APPS.map(servir));
await escuchar(http.createServer((_req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(portada()); }), 4190);
console.log('Armando la liga de prueba');
process.argv.push('--dejar');
await import('./liga.mjs');
console.log(`\nListo. Entrá a ${url(4190)}`);
