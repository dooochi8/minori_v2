# Native HTTP Bridge security preparation

This dependency-free Swift package is a pre-integration harness for HIRANO-391.
It fixes the native security boundary before a Capacitor plugin is added:

- exact HTTPS destination allowlist;
- caller credential-header rejection;
- native-only bearer injection;
- fail-closed redirect policy;
- response-header allowlist and buffered-response cap;
- metadata-only logging; and
- a Keychain store using `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`.

The tests use only synthetic values and never read or write a Keychain item.
They do not prove Capacitor integration, URLSession streaming, background recovery,
server-side expiry/revocation, or behavior on a physical iPhone/iPad.

Run:

```sh
DEVELOPER_DIR=/Users/norihitohirano/Downloads/Xcode.app/Contents/Developer swift test
```
