---
"akanjs": patch
---

In `libs/shared`, `RichMarkdownReader` reads any indentation. A list line indented by 200,000 spaces, or a fenced node
nested thousands deep, overflowed the stack and failed the write. A list now nests no deeper than a document is drawn,
with deeper items at that level, and such a fenced node is kept as a code block.
