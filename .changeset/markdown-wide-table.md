---
"akanjs": patch
---

In `libs/shared`, a markdown table with a very wide header over many short rows, or a fence of backticks that is no
fence, no longer holds the server that reads it. Short rows are filled up to the header's width only while the table
stays within 100,000 cells: 14 KB of `|` took 1.3 seconds and the time grew with the square of the text.
