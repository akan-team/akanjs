---
"akanjs": patch
---

A switch of language leaves the visitor where they are on the page. `router.setLang`, and with it `SelectLanguage` and `Link.Lang`, took a scrolled page to its top, or, where the pages are drawn in the browser, to wherever that language had been left before. The page now keeps its scroll place, also through a `.loading()` view, and stands at its end where the other text is too short for it.

The place is kept in pixels, so where the texts differ much in length another paragraph can be at it; Chrome follows the paragraph itself. An address with a `#section` that is on screen is opened at that section again.
