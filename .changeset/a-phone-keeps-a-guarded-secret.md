---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

An iPhone and an Android phone can keep a guarded secret too: `secureStorage.setLocked` stores it, and
`secureStorage.getLocked` returns it only after the phone has asked for a face, a finger or the passcode. The app lists
the `biometric` plugin for it, and Android has to be 11 or later. Elsewhere both calls reject with `UNSUPPORTED`, and
`secureStorage.isSupported("setLocked")` is false, as in an app from an older store build. The secret stays on its phone
and ends with the passcode or the screen lock. The page without a window (`background.ts`) can store one; `getLocked` is
`UNSUPPORTED` there, on a Mac too, since nobody is there to confirm. Plain secrets stay as they are.
