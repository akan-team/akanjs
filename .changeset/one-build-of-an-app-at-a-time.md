---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

Two builds of one app started at once in a checkout both finish. Each `akan build` empties `dist/apps/<app>` before it
writes there, so the second took the first one's files away: one of the two stopped with `ENOENT`, or a build finished
over a mix of both. The second now says whose build it waits for and starts when that one is done, or is killed.

The commands that package a web build (`akan build-desktop`, `build-android`, `release-ios`, `publish-update` and the
like) hold their turn until the app is packaged, which reads `dist` to the end. `akan verify` builds in a folder of its
own and waits for no build.

`akan start` also leaves the server a running desktop build has staged under the app's `.akan/desktop`; it deleted it.
