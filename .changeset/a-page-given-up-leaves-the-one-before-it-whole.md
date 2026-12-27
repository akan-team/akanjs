---
"akanjs": patch
---

In a server-rendered app, going back from a page that has not come yet leaves everything else as it was. A page on screen that was being redirected, or was being asked for again, goes on with that; until now the press had ended it, and a page that waits for its redirect could stay half empty. A Back that a press had cut short is gone on with too, so the address no longer names one page while another is on screen.

`router.back()` followed at once by `router.push()` or `router.replace()` opens the page over the one gone back to; the second move used to be lost. The page's path in the store stays that of the page on screen while the browser's Back is undone, and a page returned to in the moment its redirect arrives is redirected.

API-compatible: `CsrLocation`, the class the framework reads the address through, has two more members.
