import { copyFile, mkdir, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const root = await realpath('.');
const output = resolve(root, 'dist');
const assets = ['index.html', 'isosmart.html', 'static/landing.js', 'static/landing.css',
  'static/vendor/sweetalert2.all.min.js', 'static/vendor/sweetalert2.min.css'];
for (const asset of assets) {
  const source = resolve(root, asset);
  if (await realpath(source) !== source) throw new Error('unexpected_static_symlink');
  const target = resolve(output, asset);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(source, target);
}
