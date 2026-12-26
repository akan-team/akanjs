---
"@akanjs/native": patch
---

Mends in what a push, a guarded secret and a shortcut do when something else goes wrong at the same time.

- A Mac app that calls `setLocked` of `secureStorage` again before the first call has ended keeps the value it wrote last,
  and a `getLocked` after a `setLocked` reads the new value. An iPhone and an Android phone always did.
- Dock menu and jump list no longer show the shortcuts of somebody who signed out while the disk was full. A list that
  could not be kept leaves the one before it as it was.
- On Android, an answer to a push that the system interrupts no longer holds up the other answers under way.
- Two answers in one chat that did not get through both come back to the notifications of a phone, each with its own text.

And in `libs/shared` and `libs/util`:

- A phone hears that its answer to a push went well when the server's cache fails right after the handler. It showed "not
  sent", and the person sent it again.
- Turning notifications on works at a browser's first visit. The browser refused it while its service worker was still
  starting, and only a second press helped.

API-compatible: no name or type changes.
