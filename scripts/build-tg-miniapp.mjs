#!/usr/bin/env node
/** Bundle the shared shield note core (src/lib/shield-notes.ts +
 *  poseidon2.ts) for the TG Mini App, so website and Mini App run the
 *  exact same note/proof-input logic. Output: tg-app/miniapp/shield-core.js
 *  (global `UnnamedShield`). Run: node scripts/build-tg-miniapp.mjs */
import { build } from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
await build({
  stdin: {
    contents: `export * from './src/lib/shield-notes.ts'; export { ownerId, randomField } from './src/lib/poseidon2.ts';`,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  format: 'iife',
  globalName: 'UnnamedShield',
  minify: true,
  outfile: join(root, '..', 'tg-app', 'miniapp', 'shield-core.js'),
});
console.log('wrote tg-app/miniapp/shield-core.js');
