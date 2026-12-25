---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A page no longer loads the texts of what it opens later. Since 4.0.1 the first load of a page held the texts of
every file it opens by `import()`, also of parts most visitors never see. An `import()` now brings the texts its file
shows and the page does not hold, and gives the file once both are in, so a `lazy` piece still never shows a key such as
`report.title`. Which files these are comes with the page's own texts, so they are asked for together with the piece's
code. They are packed for each page apart: a page that opens many pieces at once asks for few files. The error texts a
page fetches once it is idle are only those it does not hold already.

Where the texts do not come, the piece keeps its waiting shape and asks again until they do. In a tab left open over a
deploy it takes them from the new build, which writes all texts of a locale to one address that no build changes and that
is served with `no-cache`. The page is not loaded or drawn again for it, so what the visitor typed stays. A build from
before this change has no such address: the page then loads anew, as it does for a piece whose code is gone.
API-compatible: `akanjs/client/dictionaryTextGroup` also exports `lateTextsGlobal` and `currentTextsUrlOf`.
