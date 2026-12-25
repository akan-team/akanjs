---
"akanjs": patch
---

In a native app, the first rise of the keyboard in a chat no longer drops frames. Where the composer goes was measured
when its field took focus, just as the keys set off, and the keys' timing was first set on `<html>` in the middle of the
rise; each restyled the whole page. Both now happen as the finger lands on the field, before the keys move. A field
focused without a finger is measured on focus, as before.

An app has nothing to do. The last duration of the keys is kept in `localStorage` under `akan:keyboard-duration`, beside
their height.
