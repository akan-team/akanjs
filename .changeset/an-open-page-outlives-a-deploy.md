---
"akanjs": patch
---

A button whose script a deploy took no longer does nothing. An open page loads itself anew once for such a script. Where several servers are replaced one after another, that load can come from a server that still has the old version, and the next press then found the one load spent and said nothing, for as long as the tab stayed open. The page now says that a new version is available and offers to refresh, at each press, on the web and in the browser build.

API-compatible: no name or option changed.
