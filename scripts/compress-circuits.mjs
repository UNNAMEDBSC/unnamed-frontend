#!/usr/bin/env node
/**
 * Generate gzip copies + integrity manifest for the circuit artifacts in
 * public/circuits/. The frontend (src/adapters/artifacts.ts) downloads the
 * .gz files (~52% smaller), decompresses in-browser, and verifies SHA-256
 * of the raw bytes against circuits-manifest.json before caching/proving.
 *
 * Run after replacing any wasm/zkey:
 *   node scripts/compress-circuits.mjs
 * Raw artifacts stay in place as the fallback for browsers without
 * DecompressionStream. Gzip output is deterministic (mtime 0, level 9).
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'circuits');
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

const files = {};
let rawTotal = 0;
let gzTotal = 0;
for (const name of readdirSync(dir).sort()) {
  if (!/\.(wasm|zkey)$/.test(name)) continue;
  const raw = readFileSync(join(dir, name));
  const gz = gzipSync(raw, { level: 9, mtime: 0 });
  writeFileSync(join(dir, name + '.gz'), gz);
  files[name] = {
    rawBytes: raw.length,
    gzBytes: gz.length,
    sha256: sha256(raw),
    gzSha256: sha256(gz),
  };
  rawTotal += raw.length;
  gzTotal += gz.length;
  console.log(
    `${name}: ${raw.length} -> ${gz.length} bytes (${((1 - gz.length / raw.length) * 100).toFixed(1)}% smaller)`
  );
}
writeFileSync(
  join(dir, 'circuits-manifest.json'),
  JSON.stringify({ version: 1, generatedBy: 'scripts/compress-circuits.mjs', files }, null, 2) + '\n'
);
console.log(
  `total: ${rawTotal} -> ${gzTotal} bytes (${((1 - gzTotal / rawTotal) * 100).toFixed(1)}% smaller); manifest written`
);
