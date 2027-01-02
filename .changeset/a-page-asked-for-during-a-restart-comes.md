---
"akanjs": patch
---

Under `akan start`, an open tab no longer dies when two files are saved one right after the other. The first save had the tab load its page again, and where the second one restarted the backend before that page had come, the browser was left on its own "This site can't be reached" page, which stays until someone reloads it. A constant saved a second before its dictionary was enough, and the larger the app, the longer the time in which it could happen. The dev server now answers such a page before it stops, with one that loads the address again by itself.
