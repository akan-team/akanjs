---
"akanjs": patch
---

A page you go back to is no longer stuck at what it showed the first time. An SSR page visited before was drawn from the
browser's memory and never asked for again, so a list or a total rendered on the server stayed as it was for the whole
session, even after this tab had changed it. It still shows at once. If that render is over 15 seconds old, or the tab
has written through `fetch` since, the page is now read again behind it and swapped in. Scroll, typed text and component
state are kept, and if the read fails the page stays.

`Load.View` also takes the newer record a refreshed page brings. `router.refresh()` used to leave the old one on screen.
