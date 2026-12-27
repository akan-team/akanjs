---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A server behind its gateway starts on any `PORT` up to 65535. Its replicas take websockets at `PORT` plus 10000, which
ended every one of them above 55535: the gateway listened, answered 503 and started them again and again. A replica whose
port would lie past the last one takes any free one now, and `akan start` with such an `AKAN_DEV_PORT` works too. Every
port at or below 55535 keeps the websocket ports it had.

A `PORT` no server can listen on, such as `70000` or `http`, ends the start with one line that says what to set, in
place of a stack out of the bundle. So does `PORT=0` for an app that renders pages: the server started, and every page
that read its own API answered 503. An empty `PORT=` counts as unset, so the app listens on 8282 as it does without one;
it listened on a port the system picked. `akan start` refuses an impossible `AKAN_DEV_PORT` or `PORT` the same way,
where it went on at the app's usual port without a word.

API-compatible: no declaration changed, and `port` and `wsBasePort` of `new AkanApp()` take what they took.
