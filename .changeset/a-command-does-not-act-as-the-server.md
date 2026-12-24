---
"akanjs": patch
"@akanjs/devkit": patch
---

A command run beside the server that serves an app no longer has to act as that server:

- A service may have `onServe()`. It runs only in a process that serves, after every `onInit()` and before the port
  opens or a schedule runs, once in each replica and each batch process, and library services' hooks run with the app's
  as `onInit` does. An `ops` command, `akan migrate`, a console and a script never run it. Work that takes over what a
  stopped server left open, such as ending old leases or closing cards nobody answered, belongs there: in `onInit()` it
  also ran for `bun main.js ops migrate list`, and ended what the living server still held.
- `onInit()` still runs in every process that starts the app, so nothing written for it changes.
- `ops migrate list`, `indexes` and `prune-indexes` open the database alone: no service, signal or adaptor of the app
  starts. They used to start the whole app without a port.

API-compatible: `onServe` on a service does nothing until it is overridden, and `AkanServer.openDatabase()` is new. A
service that already has a method of its own named `onServe` now has it run at the start.
