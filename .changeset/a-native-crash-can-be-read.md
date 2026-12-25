---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

**A crash of an app's native part reaches the app's error reports.** With `setClientReport` on, a native app's page now also
tells its server of an earlier run that ended badly. It goes as a `BrowserError` of kind `crash`, with the exception or
signal, the frames, and the version, build and web bundle that ended.

- Android: an uncaught exception, a crash in native code, an app the system ended for not answering, one that could not
  start, one taken away in front for its memory, and a page process that ended in front.
- iOS: the crash reports the system hands the app at its next start, and a page process that ended in front.
- macOS: the crash report the system wrote, and a page process that ended.
- Windows and Linux: the place of a panic in the shell, a page process that ended or, on Windows, stopped answering, and any
  other run that ended without quitting, which may also be one somebody ended by hand.

An end is sent once, by the first start that reaches a page. The same end again is counted and sent a day later at the
earliest. When a limit of `setClientReport` turns one away, the server answers the app 429 instead of the empty 204 and the
app sends it at its next start. An app swiped away, forced to quit or replaced by an update is not reported on phones and macOS. No exception
message and nothing about the person is sent, and an app whose server takes no reports sends none.
`akan release-ios` and `release-android` name the crash data to declare in the store's privacy form.

**An App Bundle carries the R8 mapping**, so Play Console shows a crash's own class and method names without an upload. The
APKs Play serves do not carry it.

API-compatible: `BrowserErrorKind` gains `"crash"`, the kind of a report only a native app of this version sends.
