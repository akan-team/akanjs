---
"akanjs": patch
---

An app records where its user goes while the phone is in the pocket. Name it in `akan.config.ts`, `native: { permissions: ["location"], background: ["location"] }`, and start a track on the screen:

```ts
import { track } from "akanjs/client/native/track";

await track.start({ title: "Recording your run", distance: 20 });
track.listen("point", (point) => drawPoint(point));
```

- The points are in a file of the app, so none is lost while the page sleeps or when the app is ended: `track.points({ after })` reads them, and `track.start({ append: true, … })` goes on.
- The new `positions` handler of `background.ts` gets them about once a minute, to send them to the server. What fails comes again.
- The track belongs to the person who was signed in: it ends and goes when they sign out. `background.left()` hands over the rest once more and says how many points are left.
- "While in use" is permission enough. iOS shows its location mark, Android a notification with your title.
- Swiping the app away ends the track on an iPhone and not on Android.
- A browser and the desktops answer `UNSUPPORTED`.

It ran on the iPhone simulator and an Android emulator, not on a real phone yet.

An app that only asks for a place, with `permissions: ["location"]` alone, is built as before: no service and no background mode.

API-compatible: `NativeBackground` takes one more name, `background()` one more handler, and `akanjs/client/native/track` is new.
