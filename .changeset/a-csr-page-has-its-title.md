---
"akanjs": patch
"@akanjs/devkit": patch
---

A page of a CSR app has the title its `.head()` names (#1414). The browser tab, the window list and a screen reader had
the app's name on every page. The title is taken once the page is drawn, and a page come back to has its own again
without asking for its data twice. A title the app writes to `document.title` itself stands, so nothing changes for an
app that had to do it by hand; take that code out to let `.head()` name the pages. A title `setCsrHead` gave
stands for its own address. `description`, the theme color and the other tags of a `.head()` are still read by a server
render alone.
