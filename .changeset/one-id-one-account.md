---
"akanjs": patch
---

In `libs/shared`, two accounts can no longer end up with one sign-in id or one phone number. Two sign-up drafts with the
same address or number, activated at the same moment, both became accounts, and so did a draft whose id an account had
taken after it was typed. Changing the id or number of an active account had the same gap. The id and the number are now
held while they are looked up and taken, and activation looks them up again: the later one is refused with
`user.error.accountIdAlreadyExists` or `user.error.phoneAlreadyExists`, also when an administrator activates it.
