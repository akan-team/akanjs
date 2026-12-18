---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

On Windows, `akan build-desktop` and `akan start-desktop --release` check, before anything builds, whether the app built last is still running from the folder the build empties, and stop at once with the path of its .exe to quit. They used to find out only after the app's web build, which can run for minutes.
