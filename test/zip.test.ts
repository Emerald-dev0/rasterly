import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { extractZip } from '../src/server/zip.js';

function crc32(buf: Buffer): number {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function buildZip(files: { name: string; data: Buffer; deflate?: boolean }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const stored = f.deflate ? deflateRawSync(f.data) : f.data;
    const method = f.deflate ? 8 : 0;
    const crc = crc32(f.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, stored);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(stored.length, 20);
    central.writeUInt32LE(f.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + stored.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

describe('extractZip', () => {
  it('extracts stored and deflated entries with nested paths', () => {
    const zip = buildZip([
      { name: 'index.html', data: Buffer.from('<h1>hi</h1>') },
      { name: 'assets/man.png', data: Buffer.from([1, 2, 3, 4]) },
      { name: 'assets/fonts/brand.woff2', data: Buffer.from('fontdata'), deflate: true },
      { name: 'assets/', data: Buffer.from('') },
    ]);
    const entries = extractZip(zip);
    expect(entries.map((e) => e.path).sort()).toEqual([
      'assets/fonts/brand.woff2',
      'assets/man.png',
      'index.html',
    ]);
    const font = entries.find((e) => e.path.endsWith('.woff2'));
    expect(font?.data.toString()).toBe('fontdata');
  });

  it('preserves filenames containing spaces', () => {
    const zip = buildZip([{ name: 'assets/my image.png', data: Buffer.from([9]) }]);
    expect(extractZip(zip)[0].path).toBe('assets/my image.png');
  });

  it('rejects non-zip input', () => {
    expect(() => extractZip(Buffer.from('not a zip'))).toThrow();
  });
});