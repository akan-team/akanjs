---
"@akanjs/native": patch
---

- What a desktop app's child processes and its carried server started ends with the app: on Windows always, and on macOS and Linux also when the app is killed.
- A desktop update killed while it is put in place leaves an app that starts, on macOS and Linux.
- A phone downloads an update's files four at a time, tries a failed file three times, and goes on from what it has after a failure. This reaches phones with the next store build.
- `updates.getState()` reports the app's build time as `sequence` while the app runs its own bundle, where it reported 0.
- An app installed on Linux with `install.sh` keeps its menu entry, name and icon through an update and hides no other program's icon, and `uninstall.sh` closes an open copy first.
- `publish-update --republish` rolls back the channel of any desktop OS from any computer that holds the key.
- The desktop shell builds with `cookie` 0.18.3, which fixes a moderate advisory.
