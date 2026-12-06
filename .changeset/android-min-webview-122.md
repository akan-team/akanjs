---
"akanjs": minor
"@akanjs/native": minor
---

feat(native): an Android app's minimum WebView is 122

akanjs's page code uses iterator helpers, which Chromium has from 122. On an older Android System WebView every
query and mutation the fetch client made threw before it was sent, so an app drew its sign-in screen and nothing past
it. `android.minWebViewVersion` now defaults to 122 and takes no lower value, so such a device sees the shell's own
"update Android System WebView" screen with a Play button instead. The default was 94.

Upgrade: rebuild the app. A config that sets `android.minWebViewVersion` below 122 is refused; remove the key or raise
it.
