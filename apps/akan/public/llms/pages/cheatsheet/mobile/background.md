# Background

- Source: /cheatsheet/mobile/background
- Mirror: /llms/pages/cheatsheet/mobile/background.md
- Section: cheatsheet
- Category: Native
- Priority: P2

## Headings

- Sound (#background-sound)
- Files (#background-transfers)
- Work Without a Window (#background-page)
- On a Schedule (#background-schedule)
- Record the Way (#background-track)
- At a Place (#background-places)
- Record Sound (#background-recording)
- Signing Out (#background-sign-out)

## Content

### Sound

A phone stops an app soon after it leaves the screen. With `"audio"` in `native.background`, a sound the user started plays on. The desktops need no setting.

**apps/myapp/akan.config.ts**

```ts
native: {
  background: ["audio"],
},
```

Play an `<audio>` and fill in `navigator.mediaSession`, as in a browser. It draws the lock screen's controls, and a handler hears their buttons:

**apps/myapp/webkit/useEpisode.tsx**

```ts
"use client";

interface Episode {
  title: string;
  show: string;
  cover: string;
  url: string;
}

const audio = typeof Audio === "undefined" ? null : new Audio();

export const useEpisode = () => ({
  play: async (episode: Episode, onNext: () => void) => {
    if (!audio) return;
    audio.src = episode.url;
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: episode.title,
        artist: episode.show,
        artwork: [{ src: episode.cover, sizes: "512x512" }],
      });
      navigator.mediaSession.setActionHandler("nexttrack", onNext);
    }
    audio.onended = onNext;
    await audio.play();
  },
});
```

**Start it while the app is open.** Android refuses to start one from the background. The next track of a list may follow by itself.

**Play and pause need no handler.** Without one they act on the element that played last, and so does the seek bar. A call pauses the sound and gives it back.

**Ten minutes after a pause Android lets the app go.** Its controls leave the lock screen, and the user opens the app to play on.

**Use `<audio>` on iOS.** It stops a `<video>` and Web Audio when the app leaves the screen.

**The stores ask about it.** A release build prints what to write to App Review and in the Play Console.

### Files

With `"transfers"` a download or an upload goes on behind another app, after a lost network and after a restart. It reaches the servers the page may fetch from (`native.csp`).

**apps/myapp/webkit/useMaps.tsx**

```ts
"use client";

import { usePluginEvent } from "akanjs/client/native";
import { type TransferEnd, transfers } from "akanjs/client/native/transfers";

export const useMaps = (onEnd: (end: TransferEnd) => void) => {
  usePluginEvent(transfers, "end", onEnd);
  return {
    save: async (city: string, url: string) =>
      await transfers.download({
        url,
        to: { base: "data", path: `maps/${city}.zip` },
        network: "unmetered",
        title: `Map of ${city}`,
      }),
  };
};
```

**The file is there when `end` says `done`.** The event waits on the device until a page on the screen listens, and comes once.

**Give a `title` to what the user asked for, and only to that.** Android 14 shows it in a notification with a cancel button and sets no time limit. Without one the system runs the transfer when it sees fit, ten minutes at a time.

**`transfers.upload` sends a file of the app** as the body, or as a field of a form with `form`. It starts over when the line breaks; a video goes in parts, see Large Files.

**Send no key to a server that may redirect elsewhere.** Android and a desktop refuse a redirect out of `native.csp`. iOS follows it first and refuses it after.

**Swiping the app away stops a transfer on iOS.** It goes on when the app is opened again. `list()`, `pause()`, `resume()` and `cancel()` are there for a screen of your own.

**A desktop app moves files while it runs.** A browser cannot: `transfers.isSupported("download")` is false there.

### Work Without a Window

`background.ts` beside `akan.config.ts` says what the app does while nobody looks at it. Its code runs in a page the user never sees, on the phones and the desktops:

**apps/myapp/background.ts**

```ts
import { fetch } from "@apps/myapp/client";
import { refreshSession } from "@libs/shared/webkit";
import { background } from "akanjs/client";
import { badge } from "akanjs/client/native/badge";

export default background({
  push: async ({ data }) => {
    if (data.kind !== "chat") return false;
    await refreshSession("user", fetch.refreshJwt);
    if (badge.isSupported("set")) await badge.set({ count: await fetch.countUnreadChats() });
  },
  transfer: async (end) => {
    if (end.result === "done") await fetch.markMapSaved(end.id);
  },
});
```

`push` needs `permissions: ["push"]`, and `transfer` needs `background: ["transfers"]`. The server wakes the app without showing anything:

**apps/myapp/lib/chat/chat.service.ts**

```ts
await this.pushNotificationServer.sendSilent(user.notiInfo.deviceTokens, {
  data: { kind: "chat" },
  tag: "chat",
});
```

**It is help, not a promise.** A phone delivers a silent push when it sees fit, a few an hour at most, and an iPhone none after the user swiped the app away. Read the server again when the app opens.

**A page in front comes first.** If it listens for the push plugin's `received` or the transfer's `end`, it gets the event and the handler does not run.

**One event at a time, 25 seconds each.** The second argument's `signal` aborts at 20. An event whose handler fails goes to the next page that listens, a push with `late: true`.

**No component and no store.** The build refuses them and names the import. Plugins that need no window work: `badge`, `filesystem`, `http`, `local-notifications`, `preferences`, `secure-storage`, `sqlite`, `widget`.

**Try it in a debug build.** `await background.run("push", { data: { kind: "chat" } })` runs the handler and answers with its outcome and time. A dev server has no such page: build the app first.

### On a Schedule

With `"schedule"` in `native.background`, the `schedule` handlers of `background.ts` run again and again, each under a name of its own:

**apps/myapp/background.ts**

```ts
export default background({
  schedule: {
    readAhead: {
      every: "6h",
      run: async ({ signal }) => await saveNews(await fetch.latestNews(), signal),
    },
    tidy: { every: "1d", charging: true, run: async () => await dropOldFiles() },
  },
});
```

**`every` is the least time between two runs.** The phone picks the moment. iOS goes by how often the app is used, and an app nobody opens may wait for days. For an exact time, use a local notification or a push.

**`charging: true` waits for a charger** on a phone, usually at night, and gets five minutes instead of 25 seconds. A network is there on Android, and on iOS for these.

**A desktop app keeps time while it runs.** What it missed runs once after the next start. With `desktop: { quitOnLastWindowClosed: false }` it goes on after its window is closed; give Windows and Linux a tray icon to bring it back with.

**The build reads the names and times as they are written,** so write them out. An update over the air may change them. `background.run("schedule", "readAhead")` tries one in a debug build, and `schedule.list()` says when each ran last.

### Record the Way

A run or a delivery goes on in the pocket. Write `permissions: ["location"]` and `background: ["location"]`, and start a track where the user can see it:

**apps/myapp/webkit/useRun.tsx**

```ts
import { track } from "akanjs/client/native/track";

await track.start({ title: "Recording your run", distance: 20 });
const stopDrawing = track.listen("point", (point) => drawPoint(point));

const { points } = await track.points({ after: lastDrawnAt });
await track.stop();
```

**apps/myapp/background.ts**

```ts
export default background({
  positions: async ({ points }) => await fetch.addRunPoints(points),
});
```

**The points are in a file** until the next track starts or the user signs out. `point` draws the way on the screen, and `points()` brings what came while the page slept. `append: true` goes on with the last track.

**`positions` gets the new points** about once a minute while the phone moves, 500 at most, and the rest at `stop()`. What it fails to send comes again with the next ones.

**The user sees it all the time:** the location mark on an iPhone, a notification with your title on Android. "While in use" is permission enough.

**Swiping the app away ends the track on an iPhone** and not on Android. When the app starts again, `getState()` tells whether it still records.

### At a Place

The phone wakes the app where it comes to a place or leaves it. This asks for the location at all times, so write your own reason for it; the build stops without one:

**apps/myapp/akan.config.ts**

```ts
native: {
  permissions: ["location"],
  background: ["places"],
  ios: {
    infoPlist: {
      NSLocationAlwaysAndWhenInUseUsageDescription: "Tells you when your order is ready near the shop.",
    },
  },
},
```

**apps/myapp/webkit/useShopPlaces.tsx**

```ts
import { places } from "akanjs/client/native/places";

let permission = await places.requestPermission();
if (permission.location === "granted") permission = await places.requestPermission();
if (permission.always === "granted")
  await places.set({ places: [{ id: shop.id, latitude: 37.5665, longitude: 126.978, radius: 150 }] });
```

**apps/myapp/background.ts**

```ts
export default background({
  place: async ({ id, event }) => {
    if (event !== "enter") return false;
    await localNotifications.schedule({ notifications: [{ id: 1, title: "Your order is ready", body: id }] });
  },
});
```

**The permission takes two steps:** "while in use", then "always". Say why on your own screen before the second. iOS asks it once, and Android opens the app's page in the settings.

**At most 20 places, 100 meters or wider.** `set()` takes the place of the last list. An iPhone notices within minutes. Android looks every half hour, so a short visit may pass unseen there.

**An iPhone watches them longer than the app does.** Before you drop `places` from an app, ship a version that calls `places.set({ places: [] })`.

**Both stores ask about it.** Google wants a form, a video, a notice in the app and a privacy policy, and refuses an app that works without it. A release build prints what to prepare.

### Record Sound

With `permissions: ["microphone"]` and `background: ["recording"]`, a recording the user starts goes on when the phone is locked. Record as in a browser, and write each piece to a file:

**apps/myapp/webkit/useInterview.tsx**

```ts
const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
const recorder = new MediaRecorder(stream);
const path = recorder.mimeType.includes("mp4") ? "interview.m4a" : "interview.webm";
let written = Promise.resolve();
recorder.ondataavailable = ({ data }) => {
  const url = URL.createObjectURL(data);
  written = written
    .then(() => filesystem.writeFile({ base: "data", path, url, append: true }))
    .finally(() => URL.revokeObjectURL(url));
};
recorder.start(5_000);

recorder.stop();
for (const track of stream.getTracks()) track.stop();
```

**Start it on the screen.** Android shows a notification with the page's title until the last track is stopped, and an iPhone its orange dot. Neither lets an app begin to record behind another one.

**A file outlives the page.** Swiping the app away ends the page and the recording, and what was only in memory is gone.

**Only the microphone goes on.** The camera stops when the app leaves the screen, and so does Web Audio on an iPhone: give the recorder the stream itself. A phone call interrupts both.

### Signing Out

What waits on the device belongs to the person who was signed in when it came. It is given to nobody else, and goes when they sign out or somebody else signs in.

What waits

Whose

At a sign-out

What the app does before

An event no handler took

The person's

Goes

Nothing.

A download or an upload

Cancelled, no end told

Asks whether to wait for it.

A track and its points

Ends and goes

Calls stop(), then background.left(), which hands over the rest.

The places to watch

No longer watched

Nothing. It sets them again after a sign-in.

A schedule

The app's

Stays

Nothing. The handler asks who is signed in.

Files, recordings, preferences, set notifications

Deletes the person's own.

Ask what is left before you sign somebody out, by the names of the handlers. It is empty in a browser:

**apps/myapp/ui/SignOut.tsx**

```ts
const left = await background.left(); // { positions: 140, transfer: 2 }
if (left.positions || left.transfer) return setIsAsking(true); // "2 files are not sent yet"
await st.do.signoutUser();
```

**A session that ends by itself deletes nothing.** The same person finds it all when they sign in again. On a phone people share it waits, and goes on, until somebody signs in: sign each person out.

**What came while nobody was signed in** goes to whoever signs in next.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

