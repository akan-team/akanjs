---
"akanjs": patch
"@akanjs/devkit": patch
---

Dates follow a language switch made without a reload. dayjs took the page's language once at boot, so after `router.setLang("en")` in a CSR, native or desktop app, `format("ddd, MMM D")`, `fromNow()` and every other locale-bound format kept the boot language until the app restarted. dayjs now takes the language whenever it changes, and a CSR app sets it before the pages in the new language draw, so their first frame already shows dates in it.
