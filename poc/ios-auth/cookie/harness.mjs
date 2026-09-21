import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const COOKIE_NAME = '__Host-minori_session';
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

function token(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

function digest(value) {
  return createHash('sha256').update(value).digest();
}

function equalSecret(actual, expectedDigest) {
  if (typeof actual !== 'string') return false;
  const actualDigest = digest(actual);
  return actualDigest.length === expectedDigest.length && timingSafeEqual(actualDigest, expectedDigest);
}

function cookieValue(header = '') {
  for (const part of header.split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === COOKIE_NAME) return value.join('=');
  }
  return null;
}

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, { ...JSON_HEADERS, 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

function sessionCookie(id, maxAgeSeconds) {
  return `${COOKIE_NAME}=${id}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${maxAgeSeconds}`;
}

export async function startHarness({
  allowedOrigin = 'capacitor://localhost',
  sessionTtlMs = 60_000,
  streamDelayMs = 25,
  now = () => Date.now(),
  streamStep = () => delay(streamDelayMs),
} = {}) {
  const sessions = new Map();
  const runs = new Map();

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://harness.invalid');
    const origin = req.headers.origin;
    const originAllowed = origin === allowedOrigin;
    const cors = originAllowed
      ? {
          'access-control-allow-origin': allowedOrigin,
          'access-control-allow-credentials': 'true',
          vary: 'Origin',
        }
      : { vary: 'Origin' };

    if (req.method === 'OPTIONS') {
      const requestedMethod = req.headers['access-control-request-method'];
      const requestedHeaders = String(req.headers['access-control-request-headers'] ?? '')
        .toLowerCase()
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      const headersAllowed = requestedHeaders.every((value) => ['content-type', 'x-csrf-token'].includes(value));
      if (!originAllowed || !['GET', 'POST'].includes(requestedMethod) || !headersAllowed) {
        return sendJson(res, 403, { error: 'cors_preflight_rejected' }, cors);
      }
      res.writeHead(204, {
        ...cors,
        'access-control-allow-methods': 'GET, POST',
        'access-control-allow-headers': 'Content-Type, X-CSRF-Token',
        'access-control-max-age': '600',
      });
      return res.end();
    }

    if (!originAllowed) {
      return sendJson(res, 403, { error: 'origin_rejected' }, cors);
    }

    if (req.method === 'POST' && url.pathname === '/login') {
      const id = token();
      const csrf = token();
      sessions.set(id, { csrfDigest: digest(csrf), expiresAt: now() + sessionTtlMs, revoked: false });
      return sendJson(
        res,
        201,
        { csrfToken: csrf },
        { ...cors, 'set-cookie': sessionCookie(id, Math.max(1, Math.ceil(sessionTtlMs / 1000))) },
      );
    }

    const id = cookieValue(req.headers.cookie);
    const session = id && sessions.get(id);
    if (!session || session.revoked || session.expiresAt <= now()) {
      return sendJson(res, 401, { error: 'invalid_session' }, cors);
    }

    if (req.method === 'GET' && url.pathname === '/session') {
      return sendJson(res, 200, { authenticated: true }, cors);
    }

    if (req.method === 'GET' && url.pathname === '/stream/result') {
      const run = runs.get(url.searchParams.get('id'));
      if (!run) return sendJson(res, 404, { error: 'run_not_found' }, cors);
      if (run.ownerSessionId !== id) return sendJson(res, 404, { error: 'run_not_found' }, cors);
      return sendJson(res, 200, { id: run.id, status: run.status, result: run.result }, cors);
    }

    if (!equalSecret(req.headers['x-csrf-token'], session.csrfDigest)) {
      return sendJson(res, 403, { error: 'csrf_rejected' }, cors);
    }

    if (req.method === 'POST' && url.pathname === '/state') {
      return sendJson(res, 200, { updated: true }, cors);
    }

    if (req.method === 'POST' && url.pathname === '/logout') {
      session.revoked = true;
      return sendJson(res, 200, { loggedOut: true }, {
        ...cors,
        'set-cookie': `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0`,
      });
    }

    if (req.method === 'POST' && url.pathname === '/stream') {
      const runId = token(12);
      const run = { id: runId, ownerSessionId: id, status: 'running', result: null };
      runs.set(runId, run);
      res.writeHead(200, {
        ...cors,
        'cache-control': 'no-store, no-transform',
        'content-type': 'application/x-ndjson; charset=utf-8',
      });
      const events = [
        { type: 'accepted', runId },
        { type: 'delta', text: 'alpha' },
        { type: 'delta', text: 'beta' },
        { type: 'done', result: 'alphabeta' },
      ];
      for (const [index, event] of events.entries()) {
        if (!res.destroyed) res.write(`${JSON.stringify(event)}\n`);
        if (index < events.length - 1) await streamStep();
      }
      run.status = 'complete';
      run.result = 'alphabeta';
      if (!res.destroyed) res.end();
      return;
    }

    return sendJson(res, 404, { error: 'not_found' }, cors);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const harness = await startHarness();
  process.stdout.write(`cookie harness listening on ${harness.baseUrl}\n`);
  process.on('SIGINT', async () => {
    await harness.close();
    process.exit(0);
  });
}
