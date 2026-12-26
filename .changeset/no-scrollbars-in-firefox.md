---
"akanjs": patch
---

An app looks the same in Firefox where the browser draws classic scrollbars, as on Windows and with a mouse on a Mac. The framework's stylesheet hides scrollbars, and it did so with a selector only Chrome and Safari know, so Firefox drew a gray bar under every row of tabs and every wide table, and beside each page of the browser build. It now takes the standard property in Firefox.

An app that shows a scrollbar on purpose with `::-webkit-scrollbar` styles needs `scrollbar-width` (`auto` or `thin`) on the same element for Firefox, where it saw a bar without asking until now.
