---
"akanjs": patch
---

In `libs/shared`, a markdown table with a very wide header is read quickly, and so is a run of backticks that is no
fence. Short rows are filled up to the header's width only while the table stays within 100,000 cells.
