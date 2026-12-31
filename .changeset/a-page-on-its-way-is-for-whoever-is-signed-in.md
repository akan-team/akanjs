---
"akanjs": patch
---

fix: a page that is on its way as the account changes is drawn for whoever is signed in by then

A page that was still being read as somebody else signed in, or as the person signed out, was drawn for the person
before once the answer came. It is asked for again now, and what was asked for before is not drawn.

- In an app, this holds for a page or a layout that awaits its reads, and for a read that a page hands to `Load.View`,
  `Load.Edit` or `Load.Stream` without awaiting it. The guards of the route run again with the page. `Load.Page` loads
  again too, and keeps nothing of one person for the next.
- On a page that the server draws, it holds for a move to another page and for `router.refresh()`.
- A component that keeps such a read for itself, as with `useState(() => fetch.viewOrder(id))`, shows the notice of a
  read that failed.

A page whose own render signs somebody else in without redirecting, while another person is signed in, runs a second
time. A new nickname, a renewed token, another session of the same person or a session that ended by itself asks for no
page again.

API-compatible: no export changed.
