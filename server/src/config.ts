import { resolve } from 'node:path';

function int(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name}=${raw}: нужно целое число от ${min} до ${max}`);
  }
  return value;
}

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  maxInputBytes: number;
  workers: number;
  gsPath: string;
  gsTimeoutMs: number;
  sofficePath: string;
  sofficeTimeoutMs: number;
  tempTtlMs: number;
  extensionId: string;
}

export function loadConfig(): Config {
  return {
    port: int('PORT', 4400, 1, 65535),
    // Наружу контейнер публикует порт только на 127.0.0.1, см. compose.yaml.
    host: process.env.HOST || '127.0.0.1',
    dataDir: resolve(process.env.DATA_DIR || 'data'),
    maxInputBytes: int('MAX_INPUT_MB', 40, 1, 200) * 1_000_000,
    workers: int('WORKERS', 2, 1, 16),
    gsPath: process.env.GS_PATH || 'gs',
    gsTimeoutMs: int('GS_TIMEOUT_MS', 60_000, 100, 600_000),
    sofficePath: process.env.SOFFICE_PATH || 'soffice',
    sofficeTimeoutMs: int('SOFFICE_TIMEOUT_MS', 90_000, 100, 600_000),
    tempTtlMs: int('TEMP_TTL_HOURS', 24, 1, 24 * 30) * 3_600_000,
    extensionId: process.env.EXTENSION_ID || 'ocjbpjjijmnbnebaaoicnoihpgiinodg',
  };
}
