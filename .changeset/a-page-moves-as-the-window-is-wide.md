---
"akanjs": patch
"@akanjs/devkit": patch
---

A page's `transition` may have a value per width, as `topInset` does: `.config({ transition: { base: "stack", lg:
"none" } })` slides in on a phone and is switched in place on a wide window. The width as the page moves decides, also
after a tablet was turned or a window split: a page that slid in leaves in place once the window is wide, and one that
was switched in place slides out, and swipes back, once it is narrow. A move under way ends as it began. Under a layout
with `keep`, a page switched in place stays beside the others, with what was typed into it, and leaves in place.
`gesture` is on only at the widths the page slides at, and the navbar's icon for going back follows the width too.

`previousPageStays` says how long the page before stays on screen while the next one is drawn, where pages are switched
in place: a time in ms, 2000 as before, or `"untilDrawn"` for no limit. It is set on the page that comes, or on a layout
for every page under it. The page before stays usable all the while, a link with `pendingClassName` and the tab bar show
the move, and a second press or a back ends the wait.

Two things went wrong with a page left on screen like that. What the visitor scrolled in it after the press was lost: a
back brought it to where it had been at the press. And a page swiped back while the next one was being read stayed where
the finger let it go, since the back only called the move off. It comes back to its place now.

API-compatible: `PageConfig.transition` takes one more form and `previousPageStays` is optional, so every config written
so far compiles and acts as before; only code that reads `PageConfig["transition"]` back meets the wider type.
