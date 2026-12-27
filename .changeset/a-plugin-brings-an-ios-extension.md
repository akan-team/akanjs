---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

An app's own plugin may bring an iOS app extension written in Swift, such as a Quick Look preview, a keyboard or a
notification service: `ios.extensions` in its `native-plugin.json` names the extension point, the class iOS starts and
the Swift files. The build compiles it, gives it the app's version numbers, puts app and extension into the app's App
Group where it asks for that, and signs it with the profile of `<bundle id>.<suffix>`, which an iPhone build needs. What
the extension does, its memory and its review are the app's own responsibility. One that a lib's plugin brings ships
only in an app that names the plugin in `native.plugins`.

API-compatible: `ios.extensions` is new, and an app whose plugins have none builds as before.
