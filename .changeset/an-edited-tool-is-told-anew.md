---
"akanjs": patch
---

Under `akan start`, an edit of a tool's `.desc()` or arguments reaches the in-page assistant at once. The page took the saved file, but the assistant went on reading the former description and arguments of an `st.tool` until the page was reloaded, while the tool already ran its new code: with an argument added before another, the code was handed the wrong ones. A new name was taken at once, as it is now.
