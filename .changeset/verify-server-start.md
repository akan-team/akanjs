---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
"@akanjs/code": patch
"create-akan-workspace": patch
---

`akan verify` now asks whether each app's server can start, and names the file to change when it cannot. It loads the
app's `server.ts` in a process of its own and reads what a start would refuse: two different indexes of one name (an app
and a lib that extend one model can each be right and clash together), an injected service, model or signal the app does
not mount, a cycle of injections, and a cascade whose other side is not mounted. Nothing is constructed: no `onInit`
runs, and no database, port or outside service is opened, so it adds about a second for each app and needs no secret.
A change to a lib asks every app that uses it. The step is `server`, between `typecheck` and `build`.

API-compatible: `AkanServer.startProblems()` and the type `StartProblem` are new.

A service declared with `serve(..., { serverMode })` is mounted where `SERVER_MODE` is unset, as `AkanServer` already
took an unset mode to be `all`. `akan console`, `akan migrate` and scripts set none, so they left such modules out with
everything that depends on them, and an app whose other models cascade from one of those did not start there.

The refusal of two indexes of one name says what each of them holds.
