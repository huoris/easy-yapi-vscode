import sharp from 'sharp';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '..');
await sharp(path.join(projectRoot, 'assets', 'usage.svg'), { density: 192 })
  .resize(1800, 480, { fit: 'contain', background: { r: 245, g: 245, b: 245, alpha: 1 } })
  .png()
  .toFile(path.join(projectRoot, 'assets', 'usage.png'));
console.log('usage.png written');
