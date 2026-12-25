---
"akanjs": patch
---

In `libs/shared`, `RichMarkdownReader` reads any indentation. A list nests no deeper than a document is drawn, with
deeper items at that level, and a fenced node that is nested too deep is kept as a code block.
