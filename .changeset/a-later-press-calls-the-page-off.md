---
"akanjs": patch
---

Of two presses the later one wins again when it is a shallow replace. In 4.0.3-rc.0 to rc.4 a page still loading opened
although the visitor had pressed something else since: `router.replace(href, { shallow: true })`, as a tab or a back
button in a panel makes it, no longer called that page off. It does now, in an SSR and in a CSR app, also on the address
already on screen. A replace the page makes by itself, in an effect, a timer or the very press that asked for the page,
still leaves that page on its way.

API-compatible: the move a page hands the framework's own RSC client has one more optional member.
