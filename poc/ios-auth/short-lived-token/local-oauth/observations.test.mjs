import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertAuthorizationError } from './observations.mjs'
import { CALLBACK, ISSUER } from './fixture.mjs'

const validError = () => ({ status: 200, data: { redirect: true }, location: new URL(`${CALLBACK}?error=invalid_request&state=synthetic&iss=${encodeURIComponent(ISSUER)}`) })

test('計測器は500や404をOAuth拒否成功にしない（protocol成功の代用ではない）', () => {
  for (const status of [500, 404]) assert.throws(() => assertAuthorizationError({ status }, 'invalid_request', 'synthetic'))
})
test('計測器は違うerror、転送先、state、issuerを拒否する', () => {
  for (const [parameter, value] of [['error', 'invalid_scope'], ['state', 'other'], ['iss', `${ISSUER}/other`]]) {
    const result = validError()
    result.location.searchParams.set(parameter, value)
    assert.throws(() => assertAuthorizationError(result, 'invalid_request', 'synthetic'))
  }
  const wrongTarget = validError()
  wrongTarget.location.pathname = '/other'
  assert.throws(() => assertAuthorizationError(wrongTarget, 'invalid_request', 'synthetic'))
})
test('redirect不一致を未登録callbackへ転送したら計測器が拒否する', () => {
  const result = validError()
  result.location.searchParams.set('error', 'invalid_redirect')
  assert.throws(() => assertAuthorizationError(result, 'invalid_redirect', 'synthetic'))
})
