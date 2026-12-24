---
"akanjs": patch
---

In `libs/shared`, `badgeCount` of a user counts every change made at the same moment. It was read, raised by one and
written back, so ten pushes at once counted as one. `addBadgeCount` and `subBadgeCount` of the user service now add in
the database, and never go below zero. They no longer run the save hooks of `User`.

API-breaking: `User.addBadgeCount()` and `User.subBadgeCount()` are gone from the document. Call
`userService.addBadgeCount(userId)` or `userModel.addBadgeCount(userId)`.
