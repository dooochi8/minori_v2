import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { decodeJwt, decodeProtectedHeader } from 'jose'
import { startFixture, portClosed, ORIGIN, ISSUER, CALLBACK, RESOURCE, random, digest } from './fixture.mjs'
import { assertAuthorizationError } from './observations.mjs'

const evidence = {
  startedAt: new Date().toISOString(), node: process.version,
  base: '17e8a17a021d08a527d5086ec4854253194e68f7',
  boundary: 'standalone loopback OAuth; synthetic users; no product/iOS/Keychain acceptance',
  cases: [], http: [], correlation: {},
}
const secrets = new Set()
const remember = value => { if (typeof value === 'string' && value.length) secrets.add(value); return value }
const sourceFiles = ['fixture.mjs', 'run.mjs', 'observations.mjs', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']
evidence.sources = Object.fromEntries(await Promise.all(sourceFiles.map(async path => [path, digest(await readFile(new URL(path, import.meta.url)))])))

function shape(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return value.map(shape)
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shape(item)]))
  return typeof value
}

async function http(name, path, { body, form, cookie, token, origin = ORIGIN, method } = {}) {
  const url = new URL(path, ORIGIN)
  assert.ok([ORIGIN, new URL(CALLBACK).origin].includes(url.origin), 'loopback-only request')
  const headers = { origin }
  if (cookie) headers.cookie = cookie
  if (token) headers.authorization = `Bearer ${token}`
  if (body) headers['content-type'] = 'application/json'
  if (form) headers['content-type'] = 'application/x-www-form-urlencoded'
  const response = await fetch(url, {
    method: method ?? (body || form ? 'POST' : 'GET'), headers,
    body: body ? JSON.stringify(body) : form ? new URLSearchParams(form) : undefined,
    redirect: 'manual', signal: AbortSignal.timeout(10000),
  })
  const text = await response.text()
  let data
  try { data = JSON.parse(text) } catch { data = null }
  const location = response.headers.get('location') ?? (data?.redirect === true ? data.url : null) ?? data?.redirect_uri
  const safeLocation = location ? new URL(location, ORIGIN) : null
  evidence.http.push({
    name, method: method ?? (body || form ? 'POST' : 'GET'), pathname: url.pathname,
    requestQueryKeys: [...url.searchParams.keys()].sort(),
    requestBody: shape(body ?? form ?? null), cookiePresent: Boolean(cookie), clientSecretPresent: Boolean((body ?? form)?.client_secret),
    status: response.status, responseHeaderNames: [...response.headers.keys()].sort(), responseShape: shape(data),
    error: typeof data?.error === 'string' && /^[a-z_]+$/.test(data.error) ? data.error : undefined,
    location: safeLocation ? { origin: safeLocation.origin, pathname: safeLocation.pathname, queryKeys: [...safeLocation.searchParams.keys()].sort(), error: safeLocation.searchParams.get('error') } : null,
  })
  const cookies = response.headers.getSetCookie().map(item => item.split(';')[0]).join('; ')
  if (cookies) remember(cookies)
  return { status: response.status, data, location: safeLocation, cookie: cookies }
}

async function check(name, operation) {
  try {
    await operation()
    evidence.cases.push({ name, result: 'pass' })
  } catch (error) {
    evidence.cases.push({ name, result: 'fail', errorType: error.name, errorCode: /^[A-Z_]+$/.test(error.code) ? error.code : undefined })
    throw error
  }
}

let fixture
try {
  assert.equal(process.version, 'v24.11.0')
  assert.ok(await portClosed(5997), 'auth port already in use')
  assert.ok(await portClosed(5998), 'callback port already in use')
  fixture = await startFixture()
  evidence.migration = { schemaHash: digest(fixture.schema), tables: fixture.database.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(row => row.name) }
  const email = `synthetic-${random()}@example.invalid`
  const password = remember(random())
  let cookie, clientId
  await check('real-signup-verification-login', async () => {
    const signup = await http('signup', '/api/auth/sign-up/email', { body: { email, password, name: 'Synthetic OAuth Probe' } })
    assert.equal(signup.status, 200)
    assert.equal(fixture.verificationLinks.length, 1)
    const link = fixture.verificationLinks.pop()
    remember(new URL(link).searchParams.get('token'))
    assert.ok([200, 302].includes((await http('verify-email', link)).status))
    const login = await http('login', '/api/auth/sign-in/email', { body: { email, password } })
    assert.equal(login.status, 200)
    cookie = login.cookie
    assert.ok(cookie)
    evidence.correlation.userHash = digest(login.data.user.id)
    const session = fixture.database.prepare('SELECT id, userId, token FROM session').get()
    remember(session.token)
    assert.equal(digest(session.userId), evidence.correlation.userHash)
    evidence.correlation.sessionHash = digest(session.id)
    evidence.correlation.sessionTokenHash = digest(session.token)
  })
  await check('session-backed-public-client-no-secret', async () => {
    const registration = await http('create-client', '/api/auth/oauth2/create-client', {
      cookie, body: { client_name: 'Local public probe', redirect_uris: [CALLBACK],
        token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
        scope: 'read:probe write:probe offline_access', application_type: 'native' },
    })
    assert.equal(registration.status, 201)
    assert.equal(registration.data.client_secret, undefined)
    clientId = registration.data.client_id
    const row = fixture.database.prepare('SELECT * FROM oauthClient WHERE clientId = ?').get(clientId)
    assert.equal(row.tokenEndpointAuthMethod, 'none')
    assert.ok(!row.clientSecret)
    assert.equal(row.skipConsent, null)
    evidence.correlation.clientHash = digest(clientId)
    evidence.client = { authMethod: row.tokenEndpointAuthMethod, secretPresent: Boolean(row.clientSecret), applicationType: row.applicationType, redirectUris: JSON.parse(row.redirectUris) }
  })
  async function authorize(name, overrides = {}, expectedError) {
    const verifier = remember(random())
    const challenge = (await import('node:crypto')).createHash('sha256').update(verifier).digest('base64url')
    const state = remember(random())
    const query = { response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, scope: 'read:probe offline_access',
      state, code_challenge: challenge, code_challenge_method: 'S256', resource: RESOURCE, ...overrides }
    Object.keys(query).forEach(key => query[key] === undefined && delete query[key])
    const result = await http(name, `/api/auth/oauth2/authorize?${new URLSearchParams(query)}`, { cookie })
    if (expectedError) {
      assertAuthorizationError(result, expectedError, state)
      return
    }
    assert.ok(result.status === 302 || result.status === 200 && result.data?.redirect === true)
    let location = result.location
    if (location.pathname === '/consent') {
      assert.equal(location.origin, ORIGIN)
      const consent = await http(`${name}-consent`, '/api/auth/oauth2/consent', {
        cookie, body: { accept: true, oauth_query: location.search.slice(1) },
      })
      assert.equal(consent.status, 200)
      location = consent.location
    }
    assert.equal(location.origin + location.pathname, CALLBACK)
    assert.equal(location.searchParams.get('state'), state)
    assert.equal(location.searchParams.get('iss'), ISSUER)
    const code = remember(location.searchParams.get('code'))
    assert.ok(code)
    const stored = fixture.database.prepare('SELECT identifier, value FROM verification').all()
      .map(row => ({ ...row, parsed: JSON.parse(row.value) })).find(row => row.parsed.type === 'authorization_code' && row.parsed.query.state === state)
    assert.ok(stored)
    assert.equal(stored.identifier, (await import('node:crypto')).createHash('sha256').update(code).digest('base64url'))
    assert.equal(digest(stored.parsed.userId), evidence.correlation.userHash)
    assert.equal(digest(stored.parsed.sessionId), evidence.correlation.sessionHash)
    assert.equal(digest(stored.parsed.query.client_id), evidence.correlation.clientHash)
    const storedCodeHash = digest(stored.identifier)
    await http(`${name}-callback`, location)
    const callback = fixture.callbacks.at(-1)
    assert.equal(callback.code, code)
    assert.equal(callback.state, state)
    return { code, verifier, codeHash: digest(code), storedCodeHash }
  }
  async function exchange(name, grant, overrides = {}) {
    const result = await http(name, '/api/auth/oauth2/token', { form: {
      grant_type: 'authorization_code', client_id: clientId, code: grant.code,
      redirect_uri: CALLBACK, code_verifier: grant.verifier, ...overrides,
    } })
    remember(result.data?.access_token); remember(result.data?.refresh_token)
    return result
  }
  let tokens, grant
  await check('authorization-code-S256-PKCE-exchange', async () => {
    grant = await authorize('authorize-positive')
    const result = await exchange('exchange-positive', grant)
    assert.equal(result.status, 200)
    assert.equal(result.data.token_type.toLowerCase(), 'bearer')
    assert.ok(result.data.refresh_token)
    tokens = result.data
    const payload = decodeJwt(tokens.access_token)
    const header = decodeProtectedHeader(tokens.access_token)
    assert.equal(payload.iss, ISSUER)
    assert.deepEqual(payload.aud, RESOURCE)
    assert.equal(header.typ, 'at+jwt')
    assert.equal(header.alg, 'EdDSA')
    assert.equal(payload.exp - payload.iat, 300)
    assert.equal(digest(payload.sub), evidence.correlation.userHash)
    const refreshRow = fixture.database.prepare('SELECT * FROM oauthRefreshToken').get()
    assert.equal(refreshRow.token, (await import('node:crypto')).createHash('sha256').update(tokens.refresh_token).digest('base64url'))
    assert.equal(digest(refreshRow.userId), evidence.correlation.userHash)
    assert.equal(digest(refreshRow.sessionId), evidence.correlation.sessionHash)
    assert.equal(digest(refreshRow.clientId), evidence.correlation.clientHash)
    assert.equal(digest(refreshRow.authorizationCodeId), grant.storedCodeHash)
    evidence.correlation.refreshRow = { idHash: digest(refreshRow.id), userHash: digest(refreshRow.userId), sessionHash: digest(refreshRow.sessionId), clientHash: digest(refreshRow.clientId), authorizationCodeHash: digest(refreshRow.authorizationCodeId), storedTokenHash: digest(refreshRow.token) }
    evidence.token = { issuer: payload.iss, audience: payload.aud, scope: payload.scope, ttl: payload.exp - payload.iat, typ: header.typ, alg: header.alg,
      codeHash: grant.codeHash, accessHash: digest(tokens.access_token), refreshHash: digest(tokens.refresh_token), subjectHash: digest(payload.sub) }
    assert.equal((await http('resource-read', '/resource/read', { token: tokens.access_token })).status, 200)
  })
  await check('code-reuse-rejected', async () => {
    assert.equal((await exchange('code-reuse', grant)).status, 400)
    assert.equal(fixture.database.prepare('SELECT authorizationCodeId FROM oauthRefreshToken').all()
      .filter(row => digest(row.authorizationCodeId) === grant.storedCodeHash).length, 0)
  })
  for (const [name, overrides, error] of [
    ['missing-challenge', { code_challenge: undefined, code_challenge_method: undefined }, 'invalid_request'],
    ['plain-challenge', { code_challenge_method: 'plain' }, 'invalid_request'],
    ['redirect-path-mismatch', { redirect_uri: `${CALLBACK}/other` }, 'invalid_redirect'],
    ['redirect-trailing-slash', { redirect_uri: `${CALLBACK}/` }, 'invalid_redirect'],
    ['unregistered-resource', { resource: `${RESOURCE}/other` }, 'invalid_target'],
    ['unsupported-scope', { scope: 'admin:all' }, 'invalid_scope'],
  ]) await check(name, () => authorize(name, overrides, error))
  for (const [name, override, status] of [['missing-verifier', { code_verifier: '' }, 400], ['wrong-verifier', { code_verifier: random() }, 401], ['exchange-redirect-mismatch', { redirect_uri: `${CALLBACK}/other` }, 400]]) {
    await check(name, async () => {
      const invalidGrant = await authorize(`${name}-authorize`)
      const rejected = await exchange(name, invalidGrant, override)
      assert.equal(rejected.status, status)
      assert.equal(rejected.data?.access_token, undefined)
    })
  }
  for (const [name, mode, expected] of [['wrong-audience', 'wrong-aud', 401], ['wrong-issuer', 'wrong-issuer', 401], ['insufficient-scope', 'write', 403]]) {
    await check(name, async () => assert.equal((await http(name, `/resource/${mode}`, { token: tokens.access_token })).status, expected))
  }
  await check('expiry-boundary-official-verifier-clock', async () => {
    const { exp } = decodeJwt(tokens.access_token)
    for (const [name, offset, status] of [['before-exp', -1, 200], ['at-exp', 0, 401], ['after-exp', 1, 401]]) {
      fixture.clocks.set(name, new Date((exp + offset) * 1000))
      assert.equal((await http(name, `/resource/${name}`, { token: tokens.access_token })).status, status)
    }
  })
  await check('tampered-signature-rejected', async () => {
    const parts = tokens.access_token.split('.')
    const signature = Buffer.from(parts[2], 'base64url'); signature[0] ^= 1
    parts[2] = signature.toString('base64url')
    assert.equal((await http('tampered-signature', '/resource/read', { token: parts.join('.') })).status, 401)
  })
  await check('CSRF-untrusted-origin-rejected-by-library', async () => {
    const before = fixture.database.prepare('SELECT count(*) AS n FROM oauthClient').get().n
    const result = await http('csrf-create-client', '/api/auth/oauth2/create-client', { cookie, origin: 'https://untrusted.invalid', body: {
      client_name: 'Rejected', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none',
    } })
    assert.equal(result.status, 403)
    assert.equal(fixture.database.prepare('SELECT count(*) AS n FROM oauthClient').get().n, before)
  })
  async function refresh(name, token, extra = {}) {
    const result = await http(name, '/api/auth/oauth2/token', { form: { grant_type: 'refresh_token', client_id: clientId, refresh_token: token, ...extra } })
    remember(result.data?.access_token); remember(result.data?.refresh_token)
    return result
  }
  await check('refresh-rotation-and-replay-family-observation', async () => {
    const initial = await exchange('refresh-exchange', await authorize('refresh-authorize'))
    assert.equal(initial.status, 200)
    const escalation = await refresh('refresh-scope-escalation', initial.data.refresh_token, { scope: 'write:probe' })
    assert.equal(escalation.status, 400)
    assert.equal(escalation.data.error, 'invalid_scope')
    const result = await refresh('refresh-rotate', initial.data.refresh_token, { scope: 'read:probe' })
    assert.equal(result.status, 200)
    assert.notEqual(result.data.refresh_token, initial.data.refresh_token)
    assert.equal(result.data.scope, 'read:probe')
    assert.equal((await http('refreshed-resource', '/resource/read', { token: result.data.access_token })).status, 200)
    const replay = await refresh('refresh-old-replay', initial.data.refresh_token)
    assert.equal(replay.status, 400)
    const successor = await refresh('refresh-successor-after-replay', result.data.refresh_token)
    evidence.refresh = { oldHash: digest(initial.data.refresh_token), nextHash: digest(result.data.refresh_token), replayStatus: replay.status, successorAfterReplayStatus: successor.status }
    assert.equal(successor.status, 400)
  })
  await check('concurrent-refresh-single-winner-local-SQLite', async () => {
    const initial = await exchange('concurrent-exchange', await authorize('concurrent-authorize'))
    assert.equal(initial.status, 200)
    const results = await Promise.allSettled([refresh('concurrent-a', initial.data.refresh_token), refresh('concurrent-b', initial.data.refresh_token)])
    for (const result of results) assert.equal(result.status, 'fulfilled')
    const statuses = results.map(result => result.value.status).sort()
    evidence.concurrentRefresh = statuses
    assert.deepEqual(statuses, [200, 400])
  })
  await check('refresh-revoke-and-offline-JWT-limit', async () => {
    const independent = await exchange('revoke-exchange', await authorize('revoke-authorize'))
    assert.equal(independent.status, 200)
    const revoke = await http('refresh-revoke', '/api/auth/oauth2/revoke', { form: {
      client_id: clientId, token: independent.data.refresh_token, token_type_hint: 'refresh_token',
    } })
    assert.equal(revoke.status, 200)
    assert.equal((await refresh('revoked-refresh', independent.data.refresh_token)).status, 400)
    const stillValid = await http('JWT-after-refresh-revoke', '/resource/read', { token: independent.data.access_token })
    assert.equal(stillValid.status, 200)
    evidence.offlineJwtAfterRevoke = 'still accepted; not live session/membership authorization'
  })
  evidence.db = Object.fromEntries(['user', 'session', 'oauthClient', 'oauthConsent', 'oauthRefreshToken', 'jwks'].map(table => [table, fixture.database.prepare(`SELECT count(*) AS n FROM "${table}"`).get().n]))
  await check('official-JWT-plugin-session-token-route-disabled', async () => assert.equal((await http('disabled-token', '/api/auth/token', { cookie })).status, 404))
} catch (error) {
  evidence.failure = { type: error.name, code: /^[A-Z_]+$/.test(error.code) ? error.code : undefined,
    frames: String(error.stack).split('\n').slice(1).filter(line => /\/(fixture|run)\.mjs:\d+:\d+/.test(line)) }
  process.exitCode = 1
} finally {
  try { evidence.disposal = await fixture?.dispose() } catch (error) { evidence.cleanupError = error.name; process.exitCode = 1 }
  evidence.cleanup = { authPortClosed: await portClosed(5997), callbackPortClosed: await portClosed(5998), fixtureDisposed: Boolean(fixture) }
  if (!evidence.cleanup.authPortClosed || !evidence.cleanup.callbackPortClosed) process.exitCode = 1
  evidence.finishedAt = new Date().toISOString()
  evidence.result = process.exitCode ? 'fail' : 'pass'
  const output = JSON.stringify(evidence, null, 2) + '\n'
  assert.ok([...secrets].every(secret => !output.includes(secret)), 'secret found in evidence')
  const directory = new URL('./evidence/', import.meta.url)
  await mkdir(directory, { recursive: true })
  const filename = `${evidence.startedAt.replaceAll(/[:.]/g, '-')}-${random().slice(0, 6)}.json`
  await writeFile(new URL(filename, directory), output, { flag: 'wx' })
  console.log(JSON.stringify({ result: evidence.result, cases: evidence.cases, cleanup: evidence.cleanup, evidence: fileURLToPath(new URL(filename, directory)) }))
}
