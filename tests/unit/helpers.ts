import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../../server/src/app.ts';
import { loadConfig, type Config } from '../../server/src/config.ts';
import { openDb } from '../../server/src/db.ts';

export const hasGs = spawnSync(process.env.GS_PATH || 'gs', ['--version']).status === 0;
/** В Docker Ghostscript обязан быть, там пропуск считается провалом. */
export const skipGs = !hasGs && process.env.REQUIRE_GS !== '1' ? 'нет Ghostscript, запусти тесты в Docker' : false;

export async function start(options: Parameters<typeof buildApp>[2] = {}, extra: Partial<Config> = {}, dir = mkdtempSync(join(tmpdir(), 'prolezet-test-'))) {
  mkdirSync(join(dir, 'files'), { recursive: true });
  mkdirSync(join(dir, 'demo'), { recursive: true });
  const config = { ...loadConfig(), dataDir: dir, ...extra };
  const db = openDb(join(dir, 'test.db'));
  const built = await buildApp(config, db, { demoDir: join(dir, 'demo'), backoffMs: 10, ...options });
  const headers = { 'x-prolezet': '1', host: '127.0.0.1' };
  const call = async (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) => {
    const r = await built.app.inject({ method, url: `/api${url}`, headers, ...(payload ? { payload } : {}) });
    return { status: r.statusCode, data: r.json() };
  };
  const upload = async (setId: string, name: string, data: Buffer) => {
    const r = await built.app.inject({ method: 'POST', url: `/api/sets/${setId}/files`, headers: { ...headers, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) }, payload: data });
    return { status: r.statusCode, data: r.json() };
  };
  const settle = async (setId: string) => {
    for (let i = 0; i < 1500; i++) {
      const { data } = await call('GET', `/sets/${setId}`);
      if (!data.working) return data;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('очередь не успокоилась');
  };
  const close = async (keep = false) => { await built.app.close(); db.close(); if (!keep) rmSync(dir, { recursive: true, force: true }); };
  return { ...built, db, dir, config, call, upload, settle, close };
}

export const hasOffice = spawnSync(process.env.SOFFICE_PATH || 'soffice', ['--version']).status === 0;
export const skipOffice = skipGs || (!hasOffice && process.env.REQUIRE_GS !== '1' ? 'нет LibreOffice, запусти тесты в Docker' : false);
