---
"@akanjs/native": patch
---

These reach people with the next store build or installer, not with a web update.

- iPhone and Mac apps speak the app's `i18n.locales` in what the system draws, such as the buttons of `alert()`.
- A daily or weekly reminder keeps its hour in another time zone.
- An Android app follows a tapped push once, keeps a push token that was renewed while no page was open, and answers `INTERNAL` for a file too large for its memory, where it closed. The camera's permission type gains `"prompt-with-rationale"`.
- An event that a call causes at once, such as `change` of `screen-orientation` right after `lock()`, reaches a page that listens for it.
- A phone downloads an update's files four at a time, tries a failed one three times, and goes on from what it has. `updates.check()` and `updates.download()` reject with `retryable: true` for a lost line.
- `updates.getState()` reports the app's build time as `sequence` while the app runs its own bundle, where it reported 0.
- A desktop update killed while it is put in place leaves an app that starts, on macOS and Linux, and an app on a channel that went back drops the withdrawn release it had downloaded.
- What a desktop app's child processes and its carried server started ends with the app. The carried server puts a running job back into its queue before it stops.
- `akan publish-update --republish` rolls back the channel of any desktop OS from any computer that holds the key.
- An app installed on Linux with `install.sh` keeps its menu entry, name and icon through an update and hides no other program's icon. `uninstall.sh` closes an open copy first.
- The sqlite plugin refuses a statement that does not begin with a word, with `NOT_ALLOWED`. White space, comments and empty statements before it are fine. `VACUUM` takes no name but `main` and `temp`.
- On macOS, `localNotifications` answers `prompt` while the system's question is on screen, where it answered `denied`.
- A release build keeps its debug symbols in a `symbols` folder beside the output. Keep it with every release.
- `release-ios` takes `AKAN_NATIVE_IOS_IDENTITY`, `AKAN_NATIVE_IOS_PROFILE`, `AKAN_NATIVE_IOS_WIDGETS_PROFILE` and `AKAN_NATIVE_IOS_TEAM`, for a Mac with several certificates.
- A desktop app that crashes on macOS keeps the crash on the computer. The Bun runtime inside it sent a report to Bun's own service: Bun's version, the kind of system, which of Bun's features ran, addresses in its code and, when Bun itself gave up, the message it gave up with. The carried server no longer sends it either, on Windows as well, but a Windows app itself still does unless `BUN_ENABLE_CRASH_REPORTING=0` was set before it started. A value you set yourself stays.
- The desktop shell builds with `cookie` 0.18.3 and `url` 2.5.9.
