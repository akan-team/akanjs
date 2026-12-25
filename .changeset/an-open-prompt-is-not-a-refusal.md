---
"@akanjs/native": patch
"@akanjs/devkit": patch
"akanjs": patch
---

On macOS, `localNotifications` no longer answers `denied` while the system's notification prompt is still on screen.
macOS reports the permission as denied from the moment the prompt shows, so `checkPermission()` read it as a refusal, and a
second `requestPermission()` (two components asking, an effect run twice, a reloaded page) got `denied` at once with a log
line saying macOS already refused. `checkPermission()` now answers `prompt` until the user answers, and every request
waits for that one answer.

The log line for a denied bundle id now says what usually causes it in development: macOS asks once per bundle id,
whatever the build or its signature, and a prompt still open when the app quits counts as a refusal.
