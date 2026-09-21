# Native HTTP Bridge security preparation

This dependency-free Swift package is a pre-integration harness for HIRANO-391.
It fixes the native security boundary before a Capacitor plugin is added:

- exact HTTPS destination allowlist;
- caller credential-header rejection;
- native-only bearer injection;
- fail-closed redirect policy;
- response-header allowlist and buffered-response cap;
- status-only response projection with no raw body passthrough;
- metadata-only logging; and
- a Keychain store that removes legacy matching items before recreating them with
  `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` and synchronization disabled.

The tests use only synthetic values and never read or write a Keychain item.
They do not prove Capacitor integration, URLSession streaming, background recovery,
server-side expiry/revocation, or behavior on a physical iPhone/iPad.
Body-bearing endpoints remain fail-closed until a dedicated native consumer and
explicit JS-facing DTO projection are implemented for each endpoint.

Run:

```sh
DEVELOPER_DIR=/Users/norihitohirano/Downloads/Xcode.app/Contents/Developer swift test
```
