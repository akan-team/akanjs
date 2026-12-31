---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

A second `akan start` of an app that already runs leaves the first one alone on any port. A start on the same port was
refused already. On another port, which a new app folder or `AKAN_DEV_PORT` is enough for, it went ahead and emptied the
files of the running server, whose pages answered 404 from then on. It now ends with exit code 4 and names the address
the app runs at.

In the full-screen view, a second start opened a session of its own, took over the `dev.log` of the first and ended with
exit code 0. It now ends before that, with the same line and exit code.

`akan preview`, `akan studio`, `akan tunnel` and the `akan start-ios`, `akan start-android` and `akan start-desktop`
sessions use the server that runs the app, and `akan start --kill` replaces it, also on another port.
