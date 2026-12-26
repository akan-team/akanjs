---
"akanjs": patch
---

In `libs/shared`, an app can have the row of a member who left deleted: `leave: { purgeAfterDays: 30 }` in the server env.
Without it nothing changes, and the row stays with its address, password hash, phone and name, and the profile picture at its
url.

- Within the hour of a removal, the row loses its nickname and every secret field, your own included, and the profile pictures
  the member uploaded are deleted from the storage. The survey, a restriction and the agreed policies stay until the row is
  deleted, the given number of days after the removal. The keyed record the re-signup limit reads has a time of its own,
  `signup.leaveRecordDays`.
- The record of the pushes they were sent (`pushLog`) goes after the same days, or after its own 30 if that is sooner. A push
  that still names somebody who left is no longer recorded.
- It covers whoever is removed, by themselves or by an administrator, and also everybody who left before the option was set.
  None of it can be undone.
- A picture another record still names in a `File` field stays: a banner, say, or a notification. **One your app points at by an
  `ID` field, or by its address in a text, is not seen and is deleted**, so look for those before you set the option.
- A picture somebody else uploaded, the server fetched, or from before uploaders were recorded stays as well. The log names every
  picture that stays. When the storage refuses a deletion, the next hour goes on with it, and the row waits for it.

API-compatible: `user` has a new optional secret field `emptiedAt`, `FileService.fieldsNaming(fileIds)` and
`FileService.listIdsOfOthers(fileIds, uploader)` are new, and so are `DepartedMembers`, `FileHolders`, `LeaveOptions` and
`LeavePolicy` in `@libs/shared/srvkit`.
