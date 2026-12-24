---
"akanjs": patch
---

In `libs/shared`, a phone number is one number however it is typed. `010-1234-5678`, `01012345678`, `010 1234 5678` and
`+82 10-1234-5678` used to be four numbers wherever a call reached the server without the sign-in screens' own spelling.

- Each could open its own account, and a member was not found under another spelling. Numbers are now stored in the
  screens' spelling, or as `+1...` for abroad, and a row stored before in another one is still found by it.
- A phone could be sent ten codes a day for every way to place the hyphens. It gets ten in all.
- A text no phone can be dialled with is refused with `user.error.invalidPhoneNumber`, before a code is made for it.

API-compatible: `spellPhone`, `phoneSpellingsOf` and `isDialable` are new in `@libs/shared/common`.
