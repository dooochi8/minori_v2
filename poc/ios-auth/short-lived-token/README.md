# HIRANO-392 synthetic policy fixtures

This directory contains dependency-free, synthetic checks for the proposed
Keychain plus short-lived access-token boundary.

Run with the repository's pinned Node.js runtime:

```sh
PATH=/Users/norihitohirano/.nvm/versions/node/v24.11.0/bin:$PATH \
  node --test poc/ios-auth/short-lived-token/policy.test.mjs
```

`policy.mjs` is a test oracle, not an authentication library. It deliberately
does not parse JWTs, verify signatures, issue tokens, access Keychain, or call
Better Auth. Passing these tests proves only that the proposed acceptance
matrix and synthetic fixtures are internally consistent.
