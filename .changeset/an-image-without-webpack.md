---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

- An image `akan build` describes no longer installs webpack. React's server renderer names it as a peer for a bundler
  plugin no server loads, and it came with 67 packages of its own: an app without dependencies now installs 8 packages
  (12 MB) where it was 76 (39 MB). An app that depends on webpack itself keeps it.
- On Windows a build no longer loses what a process it started has just read. Now and then it said that "the signals of
  … could not be read (its process exited with code 0)" and shipped every endpoint's description in the page's
  JavaScript, or refused a server env file whose process "sent nothing". The next build of the same source was fine.
- `akan` says in one line when it runs on a Bun minor newer than the one it was tested on. An older Bun is refused, as
  before.
- The shell of a desktop app is built with `url` 2.5.9, which no longer overflows the stack on a nested `blob:` address
  (RUSTSEC-2026-0592). The shell's own code did not call the function.
