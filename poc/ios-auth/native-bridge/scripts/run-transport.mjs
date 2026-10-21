import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const root = path.resolve(packageRoot, '../../..');
const output = path.resolve(process.argv[2] ?? path.join(root, 'tmp/hirano391-native-transport-20261019/transport'));
if (!output.startsWith(path.join(root, 'tmp/hirano391-native-transport-20261019/'))) {
  throw new Error('Evidence output must stay in the assigned directory');
}
await mkdir(output, { recursive: true });
const credential = `synthetic-${randomUUID()}`;
const digest = value => createHash('sha256').update(value).digest('hex');
const requests = [];
const lifecycle = [];
const timers = new Set();
const servers = [];
const sockets = new Set();
let child;
let completed = false;

function handler(port, request, response) {
  if (request.url === '/__counts' && request.method === 'GET') {
    response.end(JSON.stringify(requests));
    return;
  }
  const operation = request.url?.split('/').at(-1);
  const authorization = request.headers.authorization ?? '';
  const entry = {
    port, operation, method: request.method,
    credentialPresent: Boolean(authorization), credentialMatches: authorization === `Bearer ${credential}`,
    credentialSHA256: digest(authorization), cookiePresent: Boolean(request.headers.cookie),
    bodyBytes: 0, bodySHA256: null, responseClosed: false,
    responseBytesSent: 0, responseBodySHA256: null,
  };
  requests.push(entry);
  const requestHash = createHash('sha256');
  request.on('data', data => { entry.bodyBytes += data.length; requestHash.update(data); });
  request.on('end', () => { entry.bodySHA256 = requestHash.digest('hex'); });
  const responseHash = createHash('sha256');
  const recordBody = body => {
    entry.responseBytesSent += Buffer.byteLength(body);
    responseHash.update(body);
  };
  const end = body => { recordBody(body); response.end(body); };
  const write = body => { recordBody(body); return response.write(body); };
  response.on('close', () => {
    entry.responseClosed = true;
    entry.responseBodySHA256 = responseHash.digest('hex');
  });
  response.setHeader('Content-Type', 'application/json');
  response.setHeader('Set-Cookie', `session=${credential}`);
  response.setHeader('Location', `http://127.0.0.1:5996/target?token=${credential}`);
  const redirect = /^(same|cross)(301|302|303|307|308)$/.exec(operation ?? '');
  if (redirect) {
    response.statusCode = Number(redirect[2]);
    response.setHeader('Location', `http://127.0.0.1:${redirect[1] === 'same' ? port : 5996}/target`);
    end(JSON.stringify({ token: credential }));
    return;
  }
  if (!entry.credentialMatches) {
    response.statusCode = 401;
    end(JSON.stringify({ error: { token: credential } }));
    return;
  }
  if (operation === 'unknownStatus') response.statusCode = 299;
  if (operation === 'unknownType') response.setHeader('Content-Type', 'text/plain');
  if (operation === 'echoedHeaders') {
    for (const name of ['ETag', 'Last-Modified', 'Retry-After', 'X-Request-ID']) response.setHeader(name, credential);
  }
  if (operation === 'oversized') {
    response.setHeader('Content-Length', String(1024 * 1024 * 1024));
    response.flushHeaders();
    write(Buffer.alloc(1024));
    return;
  }
  if (operation === 'disconnect') {
    response.setHeader('Content-Length', '1000');
    response.flushHeaders();
    write('{');
    const timer = setTimeout(() => { timers.delete(timer); response.destroy(); }, 40);
    timers.add(timer);
    return;
  }
  if (operation === 'endless' || operation === 'slow') {
    response.flushHeaders();
    const timer = setInterval(() => {
      if (!write(operation === 'endless' ? Buffer.alloc(1024) : '.')) {
        clearInterval(timer);
        timers.delete(timer);
      }
    }, operation === 'endless' ? 5 : 100);
    timers.add(timer);
    response.on('close', () => { clearInterval(timer); timers.delete(timer); });
    return;
  }
  if (request.method !== 'POST' || !request.url?.startsWith('/native-poc/')) {
    response.statusCode = 404;
  }
  end(JSON.stringify({ token: credential, session: { token: credential }, unexpected: true }));
}

async function cleanup() {
  if (completed) return;
  completed = true;
  for (const timer of timers) { clearInterval(timer); clearTimeout(timer); }
  timers.clear();
  await Promise.all(servers.map(server => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  })));
  lifecycle.push({ event: 'stopped', at: new Date().toISOString(), listening: servers.some(server => server.listening), activeSockets: sockets.size });
  await writeFile(path.join(output, 'server-trace.json'), JSON.stringify({
    productionRunnable: false, scheme: 'http', syntheticProtocol: true,
    credentialSHA256: digest(credential), requests, lifecycle,
  }, null, 2));
}

process.once('SIGINT', () => child?.kill('SIGTERM'));
process.once('SIGTERM', () => child?.kill('SIGTERM'));
try {
  for (const port of [5995, 5996]) {
    const server = http.createServer((request, response) => handler(port, request, response));
    server.on('connection', socket => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    servers.push(server);
    lifecycle.push({ event: 'started', port, at: new Date().toISOString() });
  }
  const source = spawn('node', [path.join(packageRoot, 'scripts/evidence.mjs'), 'source', output], { cwd: root, stdio: 'inherit' });
  await new Promise((resolve, reject) => {
    source.once('error', reject);
    source.once('exit', code => code === 0 ? resolve() : reject(new Error('Source receipt failed')));
  });
  child = spawn('xcrun', ['swift', 'test'], {
    cwd: packageRoot,
    env: { ...process.env, NATIVE_POC_CREDENTIAL: credential, NATIVE_POC_OUTPUT: output },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const chunks = [];
  child.stdout.on('data', data => chunks.push(data));
  child.stderr.on('data', data => chunks.push(data));
  const watchdog = setTimeout(() => child.kill('SIGTERM'), 120_000);
  let code;
  try {
    code = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => resolve(signal ? 128 : code));
    });
  } finally { clearTimeout(watchdog); }
  const log = Buffer.concat(chunks).toString();
  const leaked = log.includes(credential);
  await writeFile(path.join(output, 'swift-test.log'), log.replaceAll(credential, '[REDACTED_SYNTHETIC]'));
  await writeFile(path.join(output, 'execution.json'), JSON.stringify({
    productionRunnable: false, exitCode: code, secretInCapturedOutput: leaked,
    scheme: 'http', actualSockets: true, timestamp: new Date().toISOString(),
  }, null, 2));
  process.stdout.write(log.replaceAll(credential, '[REDACTED_SYNTHETIC]'));
  process.exitCode = code === 0 && !leaked ? 0 : 1;
} finally {
  await cleanup();
  const trace = JSON.parse(await readFile(path.join(output, 'server-trace.json'), 'utf8'));
  console.log(JSON.stringify({ requests: trace.requests.length, fixtureStopped: !trace.lifecycle.at(-1).listening, output }));
  try {
    const manifestCode = await new Promise((resolve, reject) => {
      const manifest = spawn('node', [path.join(packageRoot, 'scripts/evidence.mjs'), 'manifest', output], { cwd: root, stdio: 'inherit' });
      manifest.once('error', reject);
      manifest.once('exit', code => resolve(code ?? 1));
    });
    if (manifestCode !== 0) {
      process.exitCode = 1;
      console.error('Manifest generation failed');
    }
  } catch (error) {
    process.exitCode = 1;
    console.error(error instanceof Error ? error.message : error);
  }
}
