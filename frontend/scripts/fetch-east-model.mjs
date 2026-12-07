import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = process.env.EAST_MODEL_URL;
if (!source) {
  console.error('Set EAST_MODEL_URL to a TensorFlow.js graph model.json URL.');
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'models', 'east');

async function download(url, target) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${url}`);
  const body = new Uint8Array(await response.arrayBuffer());
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, body);
  console.log(`Saved ${target} (${(body.byteLength / 1024).toFixed(0)} KB)`);
}

const modelUrl = new URL(source);
const modelResponse = await fetch(modelUrl);
if (!modelResponse.ok) throw new Error(`${modelResponse.status} ${modelResponse.statusText} for ${source}`);
const model = await modelResponse.json();
await mkdir(root, { recursive: true });
await writeFile(resolve(root, 'model.json'), JSON.stringify(model));

const paths = new Set();
for (const group of model.weightsManifest ?? []) {
  for (const path of group.paths ?? []) paths.add(path);
}
if (paths.size === 0) throw new Error('The model.json has no weightsManifest paths.');
for (const path of paths) {
  const weightUrl = new URL(path, modelUrl);
  await download(weightUrl.href, resolve(root, path));
}
console.log('EAST model installed. Restart Vite so the new files are served.');
