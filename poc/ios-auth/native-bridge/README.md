# Native HTTP Bridge local transport PoC

This dependency-free Swift package is a pre-integration harness for HIRANO-391.
It includes a native-only URLSession transport, not a runnable production plugin:

- exact HTTPS destination allowlist;
- caller credential-header rejection;
- native-only bearer injection;
- fail-closed redirect policy;
- response-header allowlist and a receive-time byte cap (body chunks are discarded);
- status-only response projection with no raw body passthrough;
- metadata-only logging; and
- a Keychain store that removes legacy matching items before recreating them with
  `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` and synchronization disabled.

The transport accepts a closed native operation, not a caller URL/method. Its
ephemeral session has dedicated redirect/data/authentication delegates and no
cookie, cache or credential store. It uses a memory-only synthetic credential,
not Keychain. It refuses all redirects and returns after session invalidation.
Only HTTP 200 / exact application/json is projected; arbitrary JSON is discarded,
not interpreted. Remote header values are all dropped; the only DTO header is
the native canonical content-type, preventing reflected secrets in metadata.

The tests never read or write a Keychain item. They do not prove TLS, Capacitor
integration, product authentication, URLSession streaming, background recovery,
server-side expiry/revocation, or behavior on a physical iPhone/iPad.
Body-bearing endpoints remain fail-closed until a dedicated native consumer and
explicit JS-facing DTO projection are implemented for each endpoint.

Unit tests (integration explicitly skipped without the fixture runner):

```sh
DEVELOPER_DIR=/Users/norihitohirano/Downloads/Xcode.app/Contents/Developer xcrun swift test
```

Real socket integration (Node 24 + Xcode, from this package directory):

```sh
PATH=/Users/norihitohirano/.nvm/versions/node/v24.11.0/bin:$PATH \
DEVELOPER_DIR=/Users/norihitohirano/Downloads/Xcode.app/Contents/Developer \
node scripts/run-transport.mjs
```

The runner exclusively binds literal 127.0.0.1 ports 5995/5996, fails on occupied
ports without killing anything, creates a random memory-only synthetic credential,
runs Swift tests, closes its servers/connections, then saves separate normal,
negative and fault evidence plus hash/counter-only server trace and source hashes
under `tmp/hirano391-native-transport-20261019/transport` at the repository root.
After those files are written, it runs `evidence.mjs manifest` and exits non-zero
if that step fails. `manifest.json` stores SHA-256 and size for each evidence file
and is omitted from its own list.
Use a new output subdirectory as the first argument to preserve prior runs.
It uses **HTTP**, not HTTPS; there is no trust-store change or TLS bypass.
The loopback policy constructor/fixture operations only exist in DEBUG builds;
the public production policy remains exact HTTPS host / 443. Nothing in this
package enables a server Bearer protocol or exports a Capacitor method.

Receive counts may exceed the cap by the current URLSession callback chunk; no
body is accumulated by this code. This is not a measurement of Foundation/OS
memory usage. The absolute deadline stops trickle responses even below the cap.
All response body/error strings, Set-Cookie and Location stay outside the DTO and
normal logs. Raw Foundation errors are mapped to closed error codes.
Synthetic chunks are not T-STREAM-01 evidence. `productionRunnable: false`.
