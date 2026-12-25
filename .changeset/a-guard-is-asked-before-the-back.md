---
"akanjs": patch
---

On the web in Chrome, a navigation guard can refuse the browser's Back and Forward. Chrome calls the listeners of a
window in the order they were added, the capturing ones too, so the page loader heard the move first: it drew the page
under this one, and the guard was never asked. The router now hears a move before anything else on the page does.

API-compatible: `CsrLocation` gains `onPop` and `go`.
