---
"akanjs": minor
"@akanjs/native": minor
---

feat(native): Android home screen widgets and Live Updates from the same templates

`widgets.kinds` now reaches Android too: the build declares one home screen widget per kind, and the `widget` plugin draws the template the page stored as RemoteViews: stacks, text, progress bars, gauges, countdown timers and dates. A symbol node draws nothing on Android, and spacing and fixed frames take effect from Android 12. A kind takes the cells of its smallest home screen size (`small` 2×2, `medium` 4×2, `large` 4×4) and draws the matching tree as the user resizes it. The new `widget.requestPin({ kind })` asks the launcher to place one; iOS answers `UNSUPPORTED`, since there the user adds widgets from the gallery.

`liveActivity` runs on Android as an ongoing notification drawn from a new `android` section of the activity template: `title`, `text`, `progress`/`total`, a `timer` date and the status bar `chip`. Android 16 asks for a promoted Live Update with a `ProgressStyle`; Android shows it promoted only where the device has Live Updates on (Android 16 QPR1 and later). Android has no push tokens for an activity: a server changes one through the page.

A plugin manifest may now name an `android.res` folder, merged into the app's resources.

Upgrading needs no step.
