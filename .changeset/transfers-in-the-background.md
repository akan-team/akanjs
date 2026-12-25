---
"akanjs": patch
---

A phone or desktop app downloads and uploads files that go on after the app leaves the screen. Name it in `akan.config.ts`, `native: { background: ["transfers"] }`, and use `transfers` from `akanjs/client/native/transfers`.

- `transfers.download({ url, to })` and `transfers.upload({ url, from })` answer with an id at once. The system moves the file: a background session on iOS, a job on Android, the app itself on a desktop while it runs.
- A lost network is waited for, up to seven days. After a restart of the app or the phone the transfer goes on, a download from where it stopped.
- The `end` event stays on the device until a page on the screen listens, and comes once.
- With a `title`, Android 14 and newer show the transfer in a notification with a cancel button and set no time limit. Google allows that only for what the user started.
- They reach the servers the page itself may fetch from (`native.csp`), and no other, redirects included.
- `list()`, `pause()`, `resume()` and `cancel()` for a screen of your own. In a browser every method is refused as `UNSUPPORTED`.

An app that does not name it is built as before.

API-compatible: `NativeBackground` takes one more name, and `akanjs/client/native/transfers` is new.
