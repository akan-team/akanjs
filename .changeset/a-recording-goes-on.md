---
"akanjs": patch
---

A recording its user starts goes on when the phone is locked or another app is in front. Name it in `akan.config.ts`, and record as in a browser:

```ts
native: { permissions: ["microphone"], background: ["recording"] },
```

```ts
const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
new MediaRecorder(stream).start(5_000);
```

- Android shows a notification with the page's title until the last microphone track is stopped, an iPhone its orange dot.
- It has to begin on the screen, and ends when the app is swiped away: write the pieces to a file as they come.
- The camera stops when the app leaves the screen, on both phones.
- Google asks for a form and a video, Apple for the reason. A release build prints what to prepare.

It ran on an Android emulator, not on a real phone yet, and not on an iPhone at all.

An app that does not name it is built as before.

API-compatible: `NativeBackground` takes one more name.
