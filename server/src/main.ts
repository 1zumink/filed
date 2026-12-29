import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';

try { process.loadEnvFile(); } catch { /* .env необязателен */ }

const config = loadConfig();
mkdirSync(join(config.dataDir, 'files'), { recursive: true, mode: 0o700 });
const db = openDb(join(config.dataDir, 'prolezet.db'));
const { app } = await buildApp(config, db);

try {
  await app.listen({ port: config.port, host: config.host });
  console.log(`«Пролезет» работает. Демо-форма: http://localhost:${config.port}`);
} catch (error) {
  console.error((error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Порт ${config.port} занят. Поменяй PORT в .env` : error);
  process.exit(1);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    db.close();
    process.exit(0);
  });
}
