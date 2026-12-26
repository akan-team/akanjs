---
"akanjs": patch
---

An app runs something every few hours or once a day, also while nobody opens it. Name it in `akan.config.ts`, `native: { background: ["schedule"] }`, and write it into `background.ts`:

```ts
export default background({
  schedule: {
    readAhead: { every: "6h", run: async ({ signal }) => await saveNews(await fetch.latestNews(), signal) },
    tidy: { every: "1d", charging: true, run: async () => await dropOldFiles() },
  },
});
```

- `every` is the least time between two runs, `"15m"` or more. The phone picks the moment, and iOS may wait for days with an app nobody opens. For an exact time use a local notification or a push.
- `charging: true` waits for a charger on a phone and gets five minutes instead of 25 seconds.
- A desktop app keeps the time while it runs, and does what it missed once after the next start.
- Names and times are in the web bundle, so an update over the air changes them.
- `background.run("schedule", "readAhead")` tries one in a debug build, and `schedule.list()` of `akanjs/client/native/schedule` says when each ran last.

`native: { desktop: { quitOnLastWindowClosed: false } }` lets a desktop app go on after its last window was closed.

It ran on an Android emulator, and by hand on the iPhone simulator, not on a real phone yet.

An app that does not name it is built as before: no permission, no background mode, no service.

API-compatible: `NativeBackground` takes one more name, `background()` one more handler, and `quitOnLastWindowClosed` of `AkanNativeDesktopConfig` is optional.
