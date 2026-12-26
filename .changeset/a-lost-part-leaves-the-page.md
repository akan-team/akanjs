---
"akanjs": patch
---

A part loaded with `lazy()` whose file was lost with the line no longer takes the page down. Without an error boundary of the
app around it, the whole page went, with what was typed on it, and came back as a new document or stood at "try again". Now the
part shows its `loading` in its place, asks for its file again while it is drawn, at once when the device is back on the line,
and appears by itself. The framework's own late parts, such as those of `Model` and the forms, do the same without a change.

An error boundary of the app gets the error as before, and its "try again" draws the part anew.

A file a deploy took still loads the page anew, once. If that does not help, the part goes on asking, and appears if the file
comes back, as it does while servers are replaced one after another.

API-compatible: `RouteLevelBoundary` has a read-only member more; nothing is removed.
