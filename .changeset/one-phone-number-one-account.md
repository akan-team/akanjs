---
"akanjs": patch
---

In `libs/shared`, a phone number is one number however it is typed: `010-1234-5678`, `01012345678`, `010 1234 5678` or
`+82 10-1234-5678`.

- Numbers are stored in the sign-in screens' spelling, or as `+1...` for abroad. A row stored before in another one is
  still found by it.
- The ten codes a day count for the number, not for its spelling.
- A text no phone can be dialled with is refused with `user.error.invalidPhoneNumber`, before a code is made for it.

API-compatible: `spellPhone`, `phoneSpellingsOf` and `isDialable` are new in `@libs/shared/common`.
