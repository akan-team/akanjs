---
"@akanjs/native": patch
---

A notification with a long text shows on Windows, a reminder of `localNotifications.schedule()` and a push alike. Windows
takes none over 5 KB, so a long one never showed, and nothing said why. Its text is now cut to fit, at a whole character
and with an ellipsis, and a click on it brings the cut text. `data` is never cut: where it leaves no room for a text, at
about 2 KB, or 500 bytes with buttons, `schedule()` fails and says so.

API-compatible: no name or option changed.
