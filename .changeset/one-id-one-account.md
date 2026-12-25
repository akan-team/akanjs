---
"akanjs": patch
---

In `libs/shared`, a sign-in id or a phone number belongs to one account. Both are looked up again when a sign-up is
activated, also by an administrator, and when an active account changes them. The later one is refused with
`user.error.accountIdAlreadyExists` or `user.error.phoneAlreadyExists`.
