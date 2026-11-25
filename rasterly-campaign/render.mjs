import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { renderToImage, createAssetBundle, closeSharedBrowser } from '../dist/engine/index.js';

const dir = dirname(fileURLToPath(import.meta.url));

async function walk(rel) {
  const out = [];
  for (const entry of await readdir(join(dir, rel), { withFileTypes: true })) {
    const next = `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await walk(next)));
    else out.push(next);
  }
  return out;
}

const files = await walk('assets');
const entries = await Promise.all(
  files.map(async (path) => ({ path, bytes: await readFile(join(dir, path)) })),
);
const assets = createAssetBundle(entries);
const code = await readFile(join(dir, 'index.html'), 'utf8');

const base = {
  code,
  inputType: 'html',
  format: 'png',
  width: 1080,
  height: 1350,
  fullPage: false,
  transparent: false,
  backgroundColor: '#f2efe6',
  quality: 95,
};

const one = await renderToImage({ ...base, scale: 1 }, { assets });
await writeFile(join(dir, 'poster-1x.png'), one.buffer);

const two = await renderToImage({ ...base, scale: 2 }, { assets });
await writeFile(join(dir, 'poster.png'), two.buffer);

console.log('1x', one.metadata.width + 'x' + one.metadata.height, one.metadata.bytes + 'b', 'missing', one.metadata.missingAssets);
console.log('2x', two.metadata.width + 'x' + two.metadata.height, two.metadata.bytes + 'b', 'missing', two.metadata.missingAssets);
await closeSharedBrowser();