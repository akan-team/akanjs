---
"akanjs": patch
---

In `libs/shared`, an app can have the row of a member who left deleted: `leave: { purgeAfterDays: 30 }` in the server env.
Without it nothing changes, and the row stays with its address, password hash, phone and name, and the profile picture at its
url.

- Within the hour of a removal, the row loses its nickname and every secret field, your own included, and the profile pictures
  the member uploaded are deleted from the storage. The survey, a restriction and the agreed policies stay until the row is
  deleted, the given number of days after the removal. What is kept for good is the keyed record the re-signup limit reads.
- It covers whoever is removed, by themselves or by an administrator, and also everybody who left before the option was set.
  None of it can be undone.
- A picture somebody else uploaded, or from before uploaders were recorded, stays, and the log names it. When the storage
  refuses a deletion, the next hour goes on with it, and the row waits for it.

API-compatible: `user` has a new optional secret field `emptiedAt`, `FileService.eraseUpload(fileId, uploader)` is new, and so
are `DepartedMembers`, `LeaveOptions` and `LeavePolicy` in `@libs/shared/srvkit`.
