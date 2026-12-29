// PPTX внутри это zip. Нам хватает чтения оглавления и записи без хитростей, поэтому без библиотеки.
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

export interface Entry { name: string; method: number; packed: number; size: number; at: number }

/** Больше в распакованном виде не бывает у обычных презентаций, зато бывает у zip-бомб. */
const MAX_UNPACKED = 600_000_000;

/** null: это не zip или оглавление битое. */
export function entries(input: Uint8Array): Entry[] | null {
  const b = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const end = b.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0 || end + 22 > b.length) return null;
  const count = b.readUInt16LE(end + 10);
  let at = b.readUInt32LE(end + 16);
  const list: Entry[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) return null;
    const [name, extra, note] = [b.readUInt16LE(at + 28), b.readUInt16LE(at + 30), b.readUInt16LE(at + 32)];
    const entry = {
      name: b.toString('utf8', at + 46, at + 46 + name), method: b.readUInt16LE(at + 10),
      packed: b.readUInt32LE(at + 20), size: b.readUInt32LE(at + 24), at: b.readUInt32LE(at + 42),
    };
    total += entry.size;
    if (total > MAX_UNPACKED) return null;
    list.push(entry);
    at += 46 + name + extra + note;
  }
  return list;
}

export function unpack(input: Uint8Array, entry: Entry): Buffer {
  const b = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (b.readUInt32LE(entry.at) !== 0x04034b50) throw new Error('битый zip');
  const from = entry.at + 30 + b.readUInt16LE(entry.at + 26) + b.readUInt16LE(entry.at + 28);
  const packed = b.subarray(from, from + entry.packed);
  if (entry.method === 0) return packed;
  if (entry.method !== 8) throw new Error('незнакомое сжатие');
  return inflateRawSync(packed, { maxOutputLength: Math.max(1, entry.size) });
}

export function zip(files: { name: string; data: Buffer }[]): Buffer {
  const body: Buffer[] = [];
  const index: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of files) {
    const label = Buffer.from(name);
    const small = deflateRawSync(data);
    const packed = small.length < data.length ? small : data;
    // Общая часть местного заголовка и строки оглавления: от «нужна версия» до длины имени.
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(0x0800, 2);
    head.writeUInt16LE(packed === data ? 0 : 8, 4);
    head.writeUInt16LE(0x21, 8); // 1 января 1980: настоящее время работы никому знать не надо
    head.writeUInt32LE(crc32(data), 10);
    head.writeUInt32LE(packed.length, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(label.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    body.push(Buffer.from('PK\x03\x04', 'latin1'), head, label, packed);
    index.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), head, tail, label);
    offset += 4 + head.length + label.length + packed.length;
  }
  const list = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, list, end]);
}
