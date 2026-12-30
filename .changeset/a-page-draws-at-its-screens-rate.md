---
"@akanjs/native": patch
---

On a Mac with a 120 Hz screen, a desktop app's pages draw 120 times a second, as in Chrome. They drew 60 times, while
scrolling already went at 120, so what a page moves by script lagged behind. It holds for every window and external view,
and reaches people with the next installer or app update, not with a web update.

A window opened with `auxiliary: true` keeps drawing 60 times a second. It stays on the screen all day, and what it moves
by script would cost nearly twice as much.

API-compatible: no name or option changed.
