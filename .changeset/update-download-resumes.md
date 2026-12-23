---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/native": patch
---

- `updates.getState()` reports the app's build time (`embeddedSequence`) as `sequence` while the app's own bundle runs, on iOS, Android and desktop, where it reported 0. An app that holds old builds behind a required sequence no longer holds a fresh store install that is newer than it.
- A phone downloads an update's files four at a time, and Android reuses its connections instead of opening one per file. A file whose download fails is tried three times before the update fails.
- A failed download leaves the files it verified for the next attempt, which downloads only what is missing or does not match its hash. A partial download of another release is removed.

These change the iOS and Android shells, so they reach phones with the next store build.
