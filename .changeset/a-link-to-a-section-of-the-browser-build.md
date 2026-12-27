---
"akanjs": patch
---

A link to a section of a page opens at that section in the browser build too. Somebody who opened `/guide#install`, from a mail or in a new tab, saw the top of the page, where the same address on the web opened at the section. The page now goes there as soon as the section is drawn, also where it comes with a late part, and stays there while parts above it come in. It never pulls back a person who has scrolled meanwhile.

A page reached by such a link also comes back to where the person left it. Before, every way back to it jumped to the section again. A section whose name is not in Latin letters is found, and `scroll-margin-top` counts, as on the web.

API-compatible: no name or option changed.
