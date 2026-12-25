---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

Under `clientRuntime: "route"` a page no longer loads the texts of what it opens later. Since 4.0.1-rc.11 the first load
of a page held the texts of every file it opens by `import()`, also of parts most visitors never see. An `import()` now
brings its file's texts along, only those the page does not hold yet, and gives the file once both are in, so a `lazy`
piece still never shows a key such as `report.title`; a file that can show no text brings none. Where its texts do not
come within ten seconds the piece is drawn without waiting any longer.
API-compatible: `akanjs/client/dictionaryTextGroup` also exports `lateTextsGlobal` and `lateTextsUrlOf`.
