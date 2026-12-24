---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A page's first load no longer carries the error texts and descriptions it does not show. In an app with a large
dictionary, that is about a third less dictionary for most pages; nothing changes in how `l(...)` is written.

- `akan build` cuts each module's texts into labels, errors (`<module>.error.*`) and descriptions (`*.desc`). A page
  loads the labels of the modules it shows, and the errors and descriptions only where its code names them as text.
- The errors of a page's modules load two seconds after it is live, so a toast has its words even after a deploy has
  removed the files the tab was built with.
- An error or a description whose file is still on its way draws as an empty text, never as its key, and the page draws
  again once it is in. If its file cannot be loaded, an error reads as the framework's "request failed" text.
- A page with a key the build cannot read, or one that loads every store, no longer loads the whole dictionary: it
  leaves out the descriptions, or the errors too, where none can show.
- The mobile and desktop bundle still holds every text, so an app opened offline shows all of them.

API-compatible: `TranslatorGroups.missed` returns the text to show for a key still on its way, where it returned nothing.
API-compatible: the subpath `akanjs/client/dictionaryTextGroup` is new; the build and the browser share it.
