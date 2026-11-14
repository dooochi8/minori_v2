import { betterAuth } from 'better-auth'
import { isAPIError } from 'better-auth/api'
import { getMigrations } from 'better-auth/db/migration'
import { toNodeHandler } from 'better-auth/node'
import { jwt } from 'better-auth/plugins'
import { oauthProvider } from '@better-auth/oauth-provider'
import { oauthProviderResourceClient } from '@better-auth/oauth-provider/resource-client'
import { DatabaseSync } from 'node:sqlite'
import { createServer } from 'node:http'
import { randomBytes, createHash } from 'node:crypto'
import { mkdtemp, chmod, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from 'node:net'

export const ORIGIN = 'http://127.0.0.1:5997'
export const ISSUER = `${ORIGIN}/api/auth`
export const CALLBACK = 'http://127.0.0.1:5998/callback'
export const RESOURCE = 'https://minori-poc.invalid/api'
export const digest = value => createHash('sha256').update(String(value)).digest('hex')
export const random = () => randomBytes(32).toString('base64url')

async function listen(server, port) {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
}

async function stop(server) {
  if (!server?.listening) return
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve())
    server.closeAllConnections()
  })
}

export async function portClosed(port) {
  return new Promise(resolve => {
    const socket = connect({ port, host: '127.0.0.1' })
    socket.once('connect', () => { socket.destroy(); resolve(false) })
    socket.once('error', error => resolve(error.code === 'ECONNREFUSED'))
    socket.setTimeout(1500, () => { socket.destroy(); resolve(false) })
  })
}

export async function startFixture() {
  const directory = await mkdtemp(join(tmpdir(), 'minori392-oauth-'))
  await chmod(directory, 0o700)
  const database = new DatabaseSync(join(directory, 'auth.sqlite'))
  await chmod(join(directory, 'auth.sqlite'), 0o600)
  let authServer, callbackServer, disposed = false
  const callbacks = []
  const verificationLinks = []
  const clocks = new Map()
  const cleanup = { serversStopped: false, databaseClosed: false, directoryRemoved: false }
  const dispose = async () => {
    if (disposed) return cleanup
    const stopped = await Promise.allSettled([stop(authServer), stop(callbackServer)])
    cleanup.serversStopped = stopped.every(result => result.status === 'fulfilled')
    database.close()
    cleanup.databaseClosed = true
    await rm(directory, { recursive: true })
    cleanup.directoryRemoved = await stat(directory).then(() => false, error => error.code === 'ENOENT')
    verificationLinks.length = 0
    callbacks.length = 0
    disposed = true
    if (!cleanup.serversStopped) throw new Error('server shutdown failed')
    return cleanup
  }
  try {
  const auth = betterAuth({
    baseURL: ORIGIN,
    basePath: '/api/auth',
    secret: random(),
    database,
    logger: { disabled: true },
    trustedOrigins: [ORIGIN],
    disabledPaths: ['/token'],
    rateLimit: { enabled: false },
    emailAndPassword: {
      enabled: true, autoSignIn: false, requireEmailVerification: true,
      minPasswordLength: 12, maxPasswordLength: 128,
    },
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: async ({ url }) => { verificationLinks.push(url) },
    },
    session: { expiresIn: 30 * 86400, disableSessionRefresh: true, freshAge: 0 },
    plugins: [
      jwt({ jwt: { issuer: ISSUER }, jwks: { keyPairConfig: { alg: 'EdDSA' } } }),
      oauthProvider({
        loginPage: `${ORIGIN}/login`, consentPage: `${ORIGIN}/consent`,
        scopes: ['read:probe', 'write:probe', 'offline_access'],
        resources: [{ identifier: RESOURCE, allowedScopes: ['read:probe', 'write:probe', 'offline_access'] }],
        enforcePerClientResources: true, clientRegistrationDefaultResources: [RESOURCE],
        accessTokenExpiresIn: 300, refreshTokenExpiresIn: 86400,
        refreshTokenReuseInterval: 0, codeExpiresIn: 60,
      }),
    ],
  })
    const migration = await getMigrations(auth.options)
    const schema = await migration.compileMigrations()
    await migration.runMigrations()
    await auth.$context
    const verifier = oauthProviderResourceClient().getActions()
    const handler = toNodeHandler(auth)
    authServer = createServer(async (req, res) => {
      try {
        const url = new URL(req.url, ORIGIN)
        if (url.pathname.startsWith('/resource/')) {
          const mode = url.pathname.slice('/resource/'.length)
          try {
            const payload = await verifier.verifyAccessTokenRequest(new Request(url, { headers: req.headers }), {
              jwksUrl: `${ISSUER}/jwks`,
              verifyOptions: {
                issuer: mode === 'wrong-issuer' ? `${ISSUER}/other` : ISSUER,
                audience: mode === 'wrong-aud' ? `${RESOURCE}/other` : RESOURCE,
                algorithms: ['EdDSA'], typ: 'at+jwt', clockTolerance: 0,
                ...(clocks.has(mode) ? { currentDate: clocks.get(mode) } : {}),
              },
              requiredScopes: [mode === 'write' ? 'write:probe' : 'read:probe'],
            })
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ accepted: true, subjectHash: digest(payload.sub) }))
          } catch (error) {
            const status = isAPIError(error) && error.status === 'FORBIDDEN' ? 403
              : isAPIError(error) && error.status === 'UNAUTHORIZED' ? 401 : 500
            res.writeHead(status, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ accepted: false, error: status === 403 ? 'insufficient_scope' : status === 401 ? 'invalid_token' : 'unexpected_verifier_error' }))
          }
          return
        }
        await handler(req, res)
      } catch {
        res.writeHead(500)
        res.end()
      }
    })
    callbackServer = createServer((req, res) => {
      const url = new URL(req.url, CALLBACK)
      callbacks.push({ pathname: url.pathname, code: url.searchParams.get('code'), state: url.searchParams.get('state') })
      res.writeHead(url.pathname === '/callback' ? 200 : 404)
      res.end()
    })
    await listen(authServer, 5997)
    await listen(callbackServer, 5998)
    return { auth, database, schema, callbacks, verificationLinks, clocks, dispose }
  } catch (error) {
    await dispose()
    throw error
  }
}
