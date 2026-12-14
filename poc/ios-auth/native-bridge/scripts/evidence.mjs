import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)), '../../..');
const base = path.join(root, 'tmp/hirano391-native-transport-20261019');
const mode = process.argv[2];
const output = path.resolve(process.argv[3] ?? base);
if (output !== base && !output.startsWith(`${base}/`)) throw new Error('Output outside assigned evidence directory');

async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const lists = await Promise.all(entries.map(async entry => {
    const target = path.join(directory, entry.name);
    if (['.build', 'node_modules'].includes(entry.name)) return [];
    return entry.isDirectory() ? files(target) : [target];
  }));
  return lists.flat().sort();
}

async function describe(file) {
  const bytes = await readFile(file);
  return { path: path.relative(root, file), size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

if (mode === 'source') {
  const sources = await files(path.join(root, 'poc/ios-auth/native-bridge'));
  sources.push(...['docs/poc/ios-auth-native-bridge.md', 'package.json', 'pnpm-lock.yaml', 'AGENTS.md'].map(file => path.join(root, file)));
  const receipt = {
    recordedAt: new Date().toISOString(), productionRunnable: false,
    base: '17e8a17a021d08a527d5086ec4854253194e68f7',
    head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    branch: execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    dirty: execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim(),
    node: process.version,
    swift: execFileSync('xcrun', ['swift', '--version'], { cwd: root, encoding: 'utf8',
      env: { ...process.env, DEVELOPER_DIR: process.env.DEVELOPER_DIR ?? `${process.env.HOME}/Downloads/Xcode.app/Contents/Developer` } }).trim(),
    files: await Promise.all(sources.map(describe)),
  };
  await writeFile(path.join(output, 'source.json'), JSON.stringify(receipt, null, 2));
} else if (mode === 'manifest') {
  const items = (await files(output)).filter(file => file !== path.join(output, 'manifest.json'));
  const manifest = { recordedAt: new Date().toISOString(), productionRunnable: false, files: await Promise.all(items.map(describe)) };
  await writeFile(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const info = await stat(path.join(output, 'manifest.json'));
  console.log(JSON.stringify({ manifest: path.join(output, 'manifest.json'), size: info.size,
    sha256: createHash('sha256').update(await readFile(path.join(output, 'manifest.json'))).digest('hex'), files: items.length }));
} else { throw new Error('Expected source or manifest'); }
