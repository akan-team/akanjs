---
"akanjs": patch
"@akanjs/native": patch
---

On Linux, a page of a desktop app can use the camera and the microphone with WebKitGTK 2.44 (Ubuntu 24.04) too, share
the screen through the desktop's own dialog, and read the location when the app lists `location` in its permissions or
the `geolocation` plugin. An app with `desktop.recovery: "reload"` still shares no screen there.

`geolocation` and `useGeoLocation` now work on Windows and Linux, where every call was `UNSUPPORTED`. macOS stays without
them. On Windows a call whose question nobody answers fails with `NOT_FOUND` after 30 seconds.

A plugin's manifest can give each desktop system its own entry: `"desktop": { "windows": "web", "linux": "web" }`. A
system left out has none.
