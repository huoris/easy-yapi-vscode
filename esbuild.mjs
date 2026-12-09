import * as esbuild from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');
const webTreeSitter = path.join(root, 'node_modules/web-tree-sitter/tree-sitter.cjs');

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

await esbuild.build({
  entryPoints: [process.argv[2] ?? 'src/extension.ts'],
  bundle: true,
  outfile: process.argv[3] ? path.join(root, process.argv[3]) : path.join(dist, 'extension.js'),
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  external: ['vscode'],
  alias: { 'web-tree-sitter': webTreeSitter },
  sourcemap: true,
  minify: false,
  legalComments: 'none',
});

await cp(path.join(root, 'node_modules/web-tree-sitter/tree-sitter.wasm'), path.join(dist, 'tree-sitter.wasm'));
await cp(path.join(root, 'node_modules/tree-sitter-wasms/out/tree-sitter-java.wasm'), path.join(dist, 'tree-sitter-java.wasm'));
console.log('build ok');
