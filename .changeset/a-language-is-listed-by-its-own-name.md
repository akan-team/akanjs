---
"akanjs": patch
---

`SelectLanguage` lists every language by its own name: "Deutsch", "Polski", "Português (Brasil)". Only English, Korean, Japanese and the two Chinese ones had a name; a visitor read `de` and `pl` for the others. Each name is also marked with its language, so that a screen reader says it in that one. A language the browser knows no name for stays listed by its code.
