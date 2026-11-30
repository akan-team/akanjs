---
"akanjs": patch
---

feat(native): a native target's `microphone` and `speech` permissions put their usage texts on iOS and macOS, and a desktop target has its own `infoPlist`

`permissions: ["microphone"]` gives the app the microphone's usage text (and on Android `RECORD_AUDIO`), with no
plugin, for a page's `getUserMedia({ audio })`. `"speech"` adds the speech-recognition text next to the
microphone's, for `webkitSpeechRecognition`, and no longer warns that the app ships without it. On macOS a usage text
in `usageDescriptions` used to be dropped unless a plugin had put its key there first.
`native.targets.<t>.desktop.infoPlist` adds the app's own Info.plist entries to a macOS build, merged last — for
example the camera and microphone texts in the app's language. A signed build derives the microphone entitlement from
the text, wherever it came from.
