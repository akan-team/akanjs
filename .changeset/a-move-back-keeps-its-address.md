---
"akanjs": patch
---

Going back to a page that lies under a later one drawn without its layouts leaves the router at the page on screen. The
move ended before its address was written, so `st.use.pathname()`, `st.use.searchParams()` and everything that follows
them stayed at the page before, until the next move.
