import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startHarness } from './harness.mjs';

const ORIGIN = 'capacitor://localhost';
let harness;

before(async () => {
  harness = await startHarness({ allowedOrigin: ORIGIN });
});

after(async () => {
  await harness.close();
});

async function login(target = harness) {
  const response = await fetch(`${target.baseUrl}/login`, { method: 'POST', headers: { origin: ORIGIN } });
  const body = await response.json();
  return { response, csrf: body.csrfToken, cookie: response.headers.get('set-cookie').split(';', 1)[0] };
}

function ndjson(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    async next() {
      while (!buffer.includes('\n')) {
        const { done, value } = await reader.read();
        if (done) throw new Error(`stream ended with an incomplete NDJSON buffer: ${buffer}`);
        buffer += decoder.decode(value, { stream: true });
      }
      const newline = buffer.indexOf('\n');
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      return JSON.parse(line);
    },
  };
}

function controllableGate() {
  const waiters = [];
  let permits = 0;
  return {
    wait() {
      if (permits > 0) {
        permits -= 1;
        return Promise.resolve();
      }
      return new Promise((resolve) => waiters.push(resolve));
    },
    release(count = 1) {
      for (let index = 0; index < count; index += 1) {
        const waiter = waiters.shift();
        if (waiter) waiter();
        else permits += 1;
      }
    },
  };
}

async function waitForComplete(target, runId, cookie, timeoutMs = 1_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await fetch(`${target.baseUrl}/stream/result?id=${runId}`, {
      headers: { origin: ORIGIN, cookie },
    });
    if (response.status === 200) {
      const body = await response.json();
      if (body.status === 'complete') return body;
    }
    await delay(5);
  }
  throw new Error(`run ${runId} did not complete within ${timeoutMs}ms`);
}

test('session cookie has the required host-only security attributes', async () => {
  const { response } = await login();
  const setCookie = response.headers.get('set-cookie');
  assert.equal(response.status, 201);
  assert.match(setCookie, /^__Host-minori_session=/);
  assert.match(setCookie, /; Path=\//);
  assert.match(setCookie, /; HttpOnly/);
  assert.match(setCookie, /; Secure/);
  assert.match(setCookie, /; SameSite=None/);
  assert.doesNotMatch(setCookie, /; Domain=/i);
});

test('credentialed CORS reflects only the exact configured origin', async () => {
  const allowed = await fetch(`${harness.baseUrl}/login`, { method: 'POST', headers: { origin: ORIGIN } });
  assert.equal(allowed.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');

  const wrong = await fetch(`${harness.baseUrl}/login`, {
    method: 'POST',
    headers: { origin: 'https://attacker.invalid' },
  });
  assert.equal(wrong.status, 403);
  assert.equal(wrong.headers.get('access-control-allow-origin'), null);

  const absent = await fetch(`${harness.baseUrl}/login`, { method: 'POST' });
  assert.equal(absent.status, 403);

  const opaque = await fetch(`${harness.baseUrl}/login`, { method: 'POST', headers: { origin: 'null' } });
  assert.equal(opaque.status, 403);
  assert.equal(opaque.headers.get('access-control-allow-origin'), null);
});

test('preflight rejects an unlisted origin, method, or request header', async () => {
  const allowed = await fetch(`${harness.baseUrl}/state`, {
    method: 'OPTIONS',
    headers: {
      origin: ORIGIN,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type, x-csrf-token',
    },
  });
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('access-control-allow-origin'), ORIGIN);

  const extraHeader = await fetch(`${harness.baseUrl}/state`, {
    method: 'OPTIONS',
    headers: {
      origin: ORIGIN,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'x-csrf-token, x-unlisted',
    },
  });
  assert.equal(extraHeader.status, 403);

  const wrongOrigin = await fetch(`${harness.baseUrl}/state`, {
    method: 'OPTIONS',
    headers: {
      origin: 'https://attacker.invalid',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'x-csrf-token',
    },
  });
  assert.equal(wrongOrigin.status, 403);
  assert.equal(wrongOrigin.headers.get('access-control-allow-origin'), null);

  const wrongMethod = await fetch(`${harness.baseUrl}/state`, {
    method: 'OPTIONS',
    headers: {
      origin: ORIGIN,
      'access-control-request-method': 'DELETE',
      'access-control-request-headers': 'x-csrf-token',
    },
  });
  assert.equal(wrongMethod.status, 403);
});

test('state change requires both the session cookie and CSRF token', async () => {
  const { cookie, csrf } = await login();
  const noCookie = await fetch(`${harness.baseUrl}/state`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'x-csrf-token': csrf },
  });
  assert.equal(noCookie.status, 401);

  const noCsrf = await fetch(`${harness.baseUrl}/state`, {
    method: 'POST',
    headers: { origin: ORIGIN, cookie },
  });
  assert.equal(noCsrf.status, 403);

  const wrongCsrf = await fetch(`${harness.baseUrl}/state`, {
    method: 'POST',
    headers: { origin: ORIGIN, cookie, 'x-csrf-token': 'synthetic-invalid-value' },
  });
  assert.equal(wrongCsrf.status, 403);

  const wrongOrigin = await fetch(`${harness.baseUrl}/state`, {
    method: 'POST',
    headers: { origin: 'https://attacker.invalid', cookie, 'x-csrf-token': csrf },
  });
  assert.equal(wrongOrigin.status, 403);

  const accepted = await fetch(`${harness.baseUrl}/state`, {
    method: 'POST',
    headers: { origin: ORIGIN, cookie, 'x-csrf-token': csrf },
  });
  assert.equal(accepted.status, 200);
});

test('logout revokes the server-side session and expires the cookie', async () => {
  const { cookie, csrf } = await login();
  const logout = await fetch(`${harness.baseUrl}/logout`, {
    method: 'POST',
    headers: { origin: ORIGIN, cookie, 'x-csrf-token': csrf },
  });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);

  const reused = await fetch(`${harness.baseUrl}/session`, { headers: { origin: ORIGIN, cookie } });
  assert.equal(reused.status, 401);
});

test('expired sessions are rejected by the server', async () => {
  let currentTime = 1_000;
  const expiryHarness = await startHarness({
    allowedOrigin: ORIGIN,
    sessionTtlMs: 100,
    now: () => currentTime,
  });
  try {
    const { cookie } = await login(expiryHarness);
    currentTime += 101;
    const expired = await fetch(`${expiryHarness.baseUrl}/session`, { headers: { origin: ORIGIN, cookie } });
    assert.equal(expired.status, 401);
  } finally {
    await expiryHarness.close();
  }
});

test('NDJSON stream exposes separate delta events before done', async () => {
  const gate = controllableGate();
  const streamHarness = await startHarness({ allowedOrigin: ORIGIN, streamStep: () => gate.wait() });
  const { cookie, csrf } = await login(streamHarness);
  const response = await fetch(`${streamHarness.baseUrl}/stream`, {
    method: 'POST',
    headers: { origin: ORIGIN, cookie, 'x-csrf-token': csrf },
  });
  try {
    assert.equal(response.status, 200);
    const events = ndjson(response);
    const accepted = await events.next();
    assert.equal(accepted.type, 'accepted');

    gate.release();
    const firstDelta = await events.next();
    assert.deepEqual(firstDelta, { type: 'delta', text: 'alpha' });

    gate.release();
    const secondDelta = await events.next();
    assert.deepEqual(secondDelta, { type: 'delta', text: 'beta' });

    gate.release();
    const done = await events.next();
    assert.deepEqual(done, { type: 'done', result: 'alphabeta' });
  } finally {
    await streamHarness.close();
  }
});

test('final result remains retrievable by its owner after stream disconnect', async () => {
  const gate = controllableGate();
  const streamHarness = await startHarness({ allowedOrigin: ORIGIN, streamStep: () => gate.wait() });
  const { cookie, csrf } = await login(streamHarness);
  const controller = new AbortController();
  const response = await fetch(`${streamHarness.baseUrl}/stream`, {
    method: 'POST',
    headers: { origin: ORIGIN, cookie, 'x-csrf-token': csrf },
    signal: controller.signal,
  });
  try {
    assert.equal(response.status, 200);
    const accepted = await ndjson(response).next();
    assert.equal(accepted.type, 'accepted');
    controller.abort();
    gate.release(3);
    assert.deepEqual(await waitForComplete(streamHarness, accepted.runId, cookie), {
      id: accepted.runId,
      status: 'complete',
      result: 'alphabeta',
    });
  } finally {
    await streamHarness.close();
  }
});

test('stream results are session-owned and unavailable after logout or expiry', async () => {
  let currentTime = 5_000;
  const authHarness = await startHarness({
    allowedOrigin: ORIGIN,
    sessionTtlMs: 1_000,
    now: () => currentTime,
    streamStep: async () => {},
  });
  try {
    const owner = await login(authHarness);
    const other = await login(authHarness);
    const stream = await fetch(`${authHarness.baseUrl}/stream`, {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: owner.cookie, 'x-csrf-token': owner.csrf },
    });
    const ownerEvents = ndjson(stream);
    const accepted = await ownerEvents.next();
    await ownerEvents.next();
    await ownerEvents.next();
    await ownerEvents.next();

    assert.deepEqual(await waitForComplete(authHarness, accepted.runId, owner.cookie), {
      id: accepted.runId,
      status: 'complete',
      result: 'alphabeta',
    });

    const otherSession = await fetch(`${authHarness.baseUrl}/stream/result?id=${accepted.runId}`, {
      headers: { origin: ORIGIN, cookie: other.cookie },
    });
    assert.equal(otherSession.status, 404);

    const logout = await fetch(`${authHarness.baseUrl}/logout`, {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: owner.cookie, 'x-csrf-token': owner.csrf },
    });
    assert.equal(logout.status, 200);
    const afterLogout = await fetch(`${authHarness.baseUrl}/stream/result?id=${accepted.runId}`, {
      headers: { origin: ORIGIN, cookie: owner.cookie },
    });
    assert.equal(afterLogout.status, 401);

    const expiring = await login(authHarness);
    const expiringStream = await fetch(`${authHarness.baseUrl}/stream`, {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: expiring.cookie, 'x-csrf-token': expiring.csrf },
    });
    const expiringEvents = ndjson(expiringStream);
    const expiringAccepted = await expiringEvents.next();
    await expiringEvents.next();
    await expiringEvents.next();
    await expiringEvents.next();
    currentTime += 1_001;
    const afterExpiry = await fetch(`${authHarness.baseUrl}/stream/result?id=${expiringAccepted.runId}`, {
      headers: { origin: ORIGIN, cookie: expiring.cookie },
    });
    assert.equal(afterExpiry.status, 401);
  } finally {
    await authHarness.close();
  }
});
