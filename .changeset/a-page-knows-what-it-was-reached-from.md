---
"akanjs": patch
---

`movedFrom()` from `akanjs/fetch` tells a page or a layout that it is drawn for a move within the app, and from which
route: `/:lang/room/:roomId`. It is `null` for a document, a refresh, and a page read again behind what was kept. A layout
the browser still shows can leave out what only its first draw needs, as long as the browser can ask for it by itself: the
answer is kept, and Back may show it once that layout is gone. The browser says it, so it decides nothing about access.

API-compatible: `movedFrom()` is new.
