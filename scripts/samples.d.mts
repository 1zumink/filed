import type { Sharp } from 'sharp';
export function makePair(dir: string): Promise<void>;
export function scan(w: number, h: number, title: string, lines: string[], sigma?: number): Promise<Sharp>;
export function scanPdf(pages: number, w: number, h: number, title: string): Promise<Buffer>;
export function textPdf(text: string): Promise<Buffer>;
export function makeSamples(dir: string): Promise<Record<string, Buffer>>;
