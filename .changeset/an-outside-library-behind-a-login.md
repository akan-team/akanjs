---
"@akanjs/native": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
"akanjs": patch
---

A native plugin can use a library whose repository asks for a login, on Android and for an XCFramework's address:

- Set `AKAN_NATIVE_LOGIN_<HOST>` to `<user>:<password>` in your shell and in CI: `AKAN_NATIVE_LOGIN_MAVEN_EXAMPLE_COM` for `https://maven.example.com/`, with `_` for a dot and `__` for a dash. `akan lock-native`, `akan add-native-library` and the build all read it.
- It is sent to that host only. When the host hands over to another one, that one does not get it, and neither the lock nor a message holds it.
- A host that asks for a login, or refuses the one it got, is named together with the variable to set.
