import assert from 'node:assert/strict'
import { CALLBACK, ISSUER } from './fixture.mjs'

export function assertAuthorizationError(result, expectedError, state) {
  assert.ok(result.status === 302 || result.status === 200 && result.data?.redirect === true)
  const target = expectedError === 'invalid_redirect' ? `${ISSUER}/error` : CALLBACK
  assert.equal(result.location?.origin + result.location?.pathname, target)
  assert.equal(result.location.searchParams.get('error'), expectedError)
  assert.equal(result.location.searchParams.get('code'), null)
  if (target === CALLBACK) {
    assert.equal(result.location.searchParams.get('state'), state)
    assert.equal(result.location.searchParams.get('iss'), ISSUER)
  } else {
    assert.equal(result.location.searchParams.has('state'), false)
    assert.equal(result.location.searchParams.has('iss'), false)
  }
}
