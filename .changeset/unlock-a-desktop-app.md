---
"akanjs": patch
"@akanjs/native": patch
---

The `biometric` plugin works in a desktop app: Touch ID on a Mac, Windows Hello on Windows. With
`allowDeviceCredential: true` a Mac also takes an Apple Watch or the password. Windows Hello always takes its PIN as
well, so `isAvailable()` says `available: false` with `deviceCredential: true` there, and `authenticate()` needs
`allowDeviceCredential: true`. Linux and the web answer `UNSUPPORTED` as before.
