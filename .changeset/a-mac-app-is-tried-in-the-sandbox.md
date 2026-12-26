---
"akanjs": patch
"@akanjs/native": patch
---

A Mac app can be built to run in macOS's App Sandbox, which every app of the Mac App Store runs in, to see what stops
working there.

- `build({ platform: "macos", macos: { sandbox: true } })` of `akanjs/native/api` signs it so, with or without a
  certificate. The app may use the network, the files a person picks, the printer, what its usage texts name, and what
  its own entitlements add. A program it carries runs in the same sandbox.
- Such an app keeps its data in `~/Library/Containers/<app id>` and does not update itself: `updates` asks no server.
- It is a trial on your own Mac, not an app for the store, so it goes with neither `dmg`, `pkg` nor `notarize`.

API-compatible: `macos.sandbox` of `akanjs/native/api` is new and optional, and only an app built with it has `sandboxed`.
