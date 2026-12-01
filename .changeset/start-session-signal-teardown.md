---
"akanjs": patch
---

`akan start-desktop`, `start-ios` and `start-android` stop the app they started when the CLI is killed (SIGTERM) or its terminal closes (SIGHUP), as Ctrl+C does. So does `--release true`, which ran the app without stopping it on any signal.

- **What failed.** In 3.4.0-rc.2 a macOS desktop dev app opens through LaunchServices, so it is neither a child of the CLI nor in its process group. Only Ctrl+C stopped it. A SIGTERM ended the CLI at once and left the app and its `open` process running, and the next `start-desktop` handed over to that old copy and showed nothing new.
- **What it does now.** The teardowns that a Ctrl+C runs also run on SIGTERM and SIGHUP: the app, a dev server the session started, a tunnel share and the local database. They run newest first and once each, and a second signal abandons what has not finished, as a second Ctrl+C does. Such a session exits with the code its Ctrl+C exits with (130 for a `start-*` session).

Upgrading needs no step. A process manager that sends SIGTERM to `akan start --dbup` now has the local database stopped, as Ctrl+C has.
