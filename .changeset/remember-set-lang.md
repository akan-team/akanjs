---
"akanjs": patch
---

A language picked with `router.setLang` is kept for the next start. A native app (desktop or phone) keeps it in the shell's preferences, and a browser keeps it in an `akan-lang` cookie for a year. A start at an address that names no locale opens in it, ahead of the OS or browser language, and the locale proxy sends `/` there ahead of `Accept-Language`. An address that names a locale, such as a deep link, still wins, and a kept locale the app no longer lists is ignored.
