---
"akanjs": patch
---

A move inside an app reaches a keyboard and a screen reader, on a server render and in a CSR app (#1415). The new
page's title is said, or its `<h1>` where the title stays the same. Where the pressed link or button is gone with its
page, the focus goes to the `<h1>`, else to `<main>`, without a ring and without a scroll; it was lost to the top of the
document. A heading in the `<header>`, `<footer>` or `<nav>` around the page is not taken for the page's. Back returns
the focus to what was pressed there, and a tab bar keeps it on the tab. A field the page focuses itself, an open dialog and
a control that is still there keep the focus, and so does a move nobody pressed for. A change of the query alone says
and moves nothing.
