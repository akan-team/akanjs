---
"akanjs": patch
---

A page or layout can declare `.config({ ssr: "static" })` to send its HTML alone. The browser gets no React, no store and
no page payload, so a page that is only read costs no JavaScript instead of about 230 KB. Links still work, as whole-page
loads; hooks, event handlers and `Link.Back` do not run on it.

API-compatible: `SsrRenderMode` gains the member `"static"`; a page that does not name it renders as before.
