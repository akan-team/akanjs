---
"akanjs": patch
---

`resolveField(String, { perReader: (row) => … })` says in which rows a value depends on who reads it, and `perReader: false` that it does in none.

Since 4.0.10 a live list keeps what it shows of a `resolveField` that takes `.with(…)`, and reads its rows again a moment later for the value of the one who looks. That is right for an unread count or a like. A text that is the same for nearly everybody, such as a message in which only its writer sees a hidden part, came one to five seconds late after each edit, and each new message had the whole list read again. With `perReader` such a change shows at once, and nothing is read again for the field. Left out, every row counts as the reader's own, as before.

API-compatible: `resolveField` takes one more option, `perReader`; a call without it means what it meant.
