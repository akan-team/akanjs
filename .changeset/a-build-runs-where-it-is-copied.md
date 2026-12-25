---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/code": patch
"@akanjs/devkit": patch
"@akanjs/language": patch
"create-akan-workspace": patch
---

A build copied out of `dist/apps/<app>` runs on the machine that made it. Its pages answered 500 there while the
original folder was still in place, because the copy loaded the original's modules for them and with those a second
React. It now loads its own.

Every npm package carries the MIT licence text; only `akanjs` did.

New in the docs: sign-in for an app that has no accounts yet, the way from `akan build` to a running container, and
backing up and restoring a SQLite app. The first Docker Compose example keeps the uploaded files when its container is
replaced: an app deployed from the old one should mount a volume on `/workspace/local` too, after copying the files out
of the running container.
