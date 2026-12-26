---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

A Mac app can keep a guarded secret: `secureStorage.setLocked` stores it, and `secureStorage.getLocked` returns it only
after macOS has asked for Touch ID or the user's password. macOS allows that for an app that carries a provisioning
profile (`native.desktop.provisioningProfile`). In any other build, and on Windows, Linux, iPhone and Android, both calls
reject with `UNSUPPORTED`, and `secureStorage.isSupported("setLocked")` is false. Plain secrets stay as they are;
`remove` and `clear` delete the guarded ones too.

API-compatible: two new methods on an object an app only calls; the others take and return the same.
