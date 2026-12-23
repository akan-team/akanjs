---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

An app or lib can set up all its signal tests in one place. `akan test` runs its `srvkit/signalTest.spec.ts`, if it has
one, before each `*.signal.test.ts` file: environment defaults, stand-ins and `configureSignalTest(…)` calls written there
no longer have to be repeated in, or imported by, every file. It runs inside the signal test sandbox and after the
file's own data folder is made, a test file can still override what it sets, and unit tests do not load it.
