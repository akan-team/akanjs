---
"@akanjs/native": patch
---

An Android app now gets every part of the libraries its plugins bring:

- The files under a library's `assets/` and the plain files inside its JARs are packed. ML Kit's bundled barcode models were missing before.
- From a library's manifest, `uses-feature`, the last Android version a permission is asked for on, and short class names such as `.LoginActivity` count.
- `tools:node="remove"` on an element in `native.android.manifest` or `native.android.application` takes a permission, feature or component of a library out.
- A component that your app and a library both declare, such as Kakao login's activity with your scheme, is written once: your values, and what the library adds.
- Debug builds are smaller and faster to put together, since a library's `R` class holds only its own names.

A build stops where the app would fail later, and says why: two libraries with different files of one name or different values for one component, native code without `arm64-v8a`, and in a release native code that is not built for 16 KB memory pages. When R8 misses classes, the message has the lines to add to `android.proguard`.

A library is refused when a name in its archive leads out of it. Its R8 rules may use only options that name no file, and a name in its `META-INF/services` has to be a class name. Your own `android.proguard` may use every option.

A release build now follows a change of `android.proguard`. Before, it kept the code of the last build until a source file changed.
