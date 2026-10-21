import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = path.resolve(packageRoot, '../../..');
const evidenceRoot = path.join(repoRoot, 'tmp/hirano391-native-transport-20261019');

async function xcrunStub() {
  const directory = await mkdtemp(path.join(tmpdir(), 'hirano391-xcrun-'));
  const executable = path.join(directory, 'xcrun');
  await writeFile(executable, '#!/bin/sh\necho "xcrun-stub $*"\nexit 0\n');
  await chmod(executable, 0o755);
  return directory;
}

function runTransport(output, binDirectory) {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [path.join(packageRoot, 'scripts/run-transport.mjs'), output], {
      cwd: repoRoot,
      env: { ...process.env, PATH: `${binDirectory}${path.delimiter}${process.env.PATH}` },
    });
    const chunks = [];
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.stderr.on('data', chunk => chunks.push(chunk));
    child.once('error', reject);
    child.once('exit', code => resolve({ code, output: Buffer.concat(chunks).toString() }));
  });
}

test('runner writes manifest.json after trace and source files', async () => {
  const binDirectory = await xcrunStub();
  const output = path.join(evidenceRoot, `transport-manifest-${process.pid}-ok`);
  await rm(output, { recursive: true, force: true });
  try {
    const result = await runTransport(output, binDirectory);
    assert.equal(result.code, 0, result.output);
    const manifest = JSON.parse(await readFile(path.join(output, 'manifest.json'), 'utf8'));
    const names = manifest.files.map(file => path.basename(file.path));
    for (const name of ['server-trace.json', 'source.json', 'execution.json', 'swift-test.log']) {
      assert.ok(names.includes(name), result.output);
    }
    assert.equal(names.includes('manifest.json'), false);
    for (const file of manifest.files) {
      assert.match(file.sha256, /^[a-f0-9]{64}$/u);
      assert.equal(typeof file.size, 'number');
    }
    assert.match(await readFile(path.join(output, 'swift-test.log'), 'utf8'), /xcrun-stub swift test/u);
  } finally {
    await rm(output, { recursive: true, force: true });
    await rm(binDirectory, { recursive: true, force: true });
  }
});

test('runner exits non-zero when manifest generation fails', async () => {
  const binDirectory = await xcrunStub();
  const output = path.join(evidenceRoot, `transport-manifest-${process.pid}-fail`);
  await rm(output, { recursive: true, force: true });
  await mkdir(path.join(output, 'manifest.json'), { recursive: true });
  try {
    const result = await runTransport(output, binDirectory);
    assert.notEqual(result.code, 0);
    assert.match(result.output, /Manifest generation failed/u);
  } finally {
    await rm(output, { recursive: true, force: true });
    await rm(binDirectory, { recursive: true, force: true });
  }
});
