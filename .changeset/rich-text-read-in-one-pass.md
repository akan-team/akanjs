---
"akanjs": patch
---

`shared`'s `RichText` reads markdown in one pass, so its time grows with the length of the text and nothing else. Some
short texts, a few thousand escaped `\*` or a `<table>` cell that never closes, used to hold the server for seconds to
minutes, and any endpoint that takes a `RichText` field could be sent one. An app that has the `shared` library should
take this version of `common/richInlineReader.ts` and `common/richMarkdownTable.ts`; no call changes.

Every document reads as before, but for a table cell closed by the wrong tag right after an escaped backslash
(`<td>a\\</th>`): it now ends there, as it does without the backslashes.
