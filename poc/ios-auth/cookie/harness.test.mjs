import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startHarness } from './harness.mjs';

const ORIGIN = 'capacitor://localhost';
let harness;

before(async () => {
  harness = await startHarness({ allowedOrigin: ORIGIN, sessionTtlMs: 250, streamDelayMs: 20 });
});

after(async () => {
  await harness.close();
});

async function login() {
  const response = await fetch(`${harness.baseUrl}/login`, { method: 'POST', headers: { origin: ORIGIN } });
  const body = await response.json();
  return { response, csrf: body.csrfToken, cookie: response.headers.get('set-cookie').split(';', 1)[0] };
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

test('preflight rejects an unlisted origin or request header', async () => {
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
  const { cookie } = await login();
  await delay(280);
  const expired = await fetch(`${harness.baseUrl}/session`, { headers: { origin: ORIGIN, cookie } });
  assert.equal(expired.status, 401);
});

test('stream is incremental and final result remains retrievable after disconnect', async () => {
  const { cookie, csrf } = await login();
  const controller = new AbortController();
  const response = await fetch(`${harness.baseUrl}/stream`, {
    method: 'POST',
    headers: { origin: ORIGIN, cookie, 'x-csrf-token': csrf },
    signal: controller.signal,
  });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  const first = await reader.read();
  const event = JSON.parse(new TextDecoder().decode(first.value).trim());
  assert.equal(event.type, 'accepted');
  controller.abort();

  await delay(120);
  const result = await fetch(`${harness.baseUrl}/stream/result?id=${event.runId}`, {
    headers: { origin: ORIGIN, cookie },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { id: event.runId, status: 'complete', result: 'alphabeta' });
});
