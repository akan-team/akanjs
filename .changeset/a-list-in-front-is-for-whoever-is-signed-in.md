---
"akanjs": patch
---

fix: a list shows the rows of whoever is signed in, also on the page in front

- `Load.Units` on a page that is read again for another person, as after `setAuth` and `router.refresh()`, shows the
  rows that the page came with. It kept those of the person before.
- In an app, the list on the page in front is read again once another person is signed in, whether one page of the stack
  shows it or more. Its rows stay until the answer is there. Where the next one may not see the list, they go, and the
  list says so.
- A list on a page that the next person opens shows their rows also where the device's clock is ahead of the server's.

What the former person had selected goes with their rows. A new nickname, a renewed token or a session that ended by
itself changes no list, and after a sign-out the page in front stays as it is until it is left.

API-compatible: no export changed.
