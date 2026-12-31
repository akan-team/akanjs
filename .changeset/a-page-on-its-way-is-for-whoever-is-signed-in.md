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

In an app, a page that itself signs somebody in or out as it runs, while another person is signed in, is drawn as it
ends. Where it reads on after that, it runs a second time for whoever is there then: the mutation that signed them in or
out, sent with `{ duringRender: true }`, is not sent again but gives the answer it had. Its other writes are sent again.
Where something else did it, as a plain `fetch()`, the page runs three times at most, and a warning in the console names
it. Sign in from a press where a code works only once.

A new nickname, a renewed token, another session of the same person or a session that ended by itself asks for no page
again.

API-compatible: no export changed.
