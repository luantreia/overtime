// Servidor de ensayo: el backend real contra una base vacía en esta máquina.
//
//   node scripts/ensayo/servidor.mjs            (Ctrl+C lo apaga y borra la base)
//
// No puede tocar producción: arranca desde una carpeta temporal, donde no hay `.env`, y recibe sólo
// las variables escritas acá. Sin SMTP_URL no sale ningún email: el link queda en logs/combined.log.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

export const PUERTO = 5055;
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export async function levantar() {
  const carpeta = mkdtempSync(path.join(tmpdir(), 'overtime-ensayo-'));
  if (existsSync(path.join(carpeta, '.env'))) throw new Error('La carpeta del ensayo no puede tener .env');
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  const uri = mongo.getUri();
  if (!uri.startsWith('mongodb://127.0.0.1:')) { await mongo.stop(); throw new Error('La base del ensayo tiene que estar en esta máquina'); }

  const { PATH, Path, SystemRoot, TEMP, TMP } = process.env;
  const proceso = spawn(process.execPath, [path.join(raiz, 'server.js')], {
    cwd: carpeta,
    env: { PATH: PATH ?? Path, SystemRoot, TEMP, TMP, NODE_ENV: 'development', PORT: String(PUERTO), MONGO_URI: uri, JWT_SECRET: 'ensayo', JWT_REFRESH_SECRET: 'ensayo-refresh' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let salida = '';
  for (const s of [proceso.stdout, proceso.stderr]) s.on('data', (d) => { salida += d; });
  const apagar = async () => {
    proceso.kill();
    await new Promise((ok) => { if (proceso.exitCode !== null) ok(); else proceso.once('exit', ok); });
    await mongo.stop();
    writeFileSync(path.join(tmpdir(), 'overtime-ensayo-salida.log'), salida);
    try { rmSync(carpeta, { recursive: true, force: true }); } catch { /* Windows a veces la suelta tarde */ }
  };

  for (let i = 0; i < 80; i += 1) {
    if (proceso.exitCode !== null) break;
    const r = await fetch(`http://127.0.0.1:${PUERTO}/api/organizaciones`).catch(() => null);
    if (r?.ok) return { uri, carpeta, salida: () => salida, apagar };
    await new Promise((ok) => { setTimeout(ok, 500); });
  }
  await apagar();
  throw new Error(`El servidor no arrancó:\n${salida.slice(-3000)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await levantar();
  console.log(`API de ensayo: http://localhost:${PUERTO}/api\nBase: ${s.uri}\nEmails y registros: ${s.carpeta}`);
  process.on('SIGINT', async () => { await s.apagar(); process.exit(0); });
}
