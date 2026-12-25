---
"@akanjs/native": patch
---

An Android app now gets every part of the libraries its plugins bring:

- The files under a library's `assets/` and the plain files inside its JARs are packed. ML Kit's bundled barcode models were missing before.
- From a library's manifest, `uses-feature`, the last Android version a permission is asked for on, and short class names such as `.LoginActivity` count.
- `tools:node="remove"` on an element in `native.android.manifest` or `native.android.application` takes a permission, feature or component of a library out.
- Debug builds are smaller and faster to put together, since a library's `R` class holds only its own names.

A build stops where the app would fail later, and says why: two libraries with different files of one name, native code without `arm64-v8a`, and in a release native code that is not built for 16 KB memory pages. When R8 misses classes, the message has the lines to add to `android.proguard`.

A release build now follows a change of `android.proguard`. Before, it kept the code of the last build until a source file changed.
