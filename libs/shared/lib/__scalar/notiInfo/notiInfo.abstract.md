# notiInfo Abstract
Holds what a user accepts of notifications, until when they are paused, and their device tokens.

## Rules
- The setting is one of disagree, fewer, normal and block, and `normal` by default.
- Device tokens are added and removed per user. Each is a `deviceToken` scalar; an old token that is a plain string without a
  provider is dropped as it is read.
- **Never write by a dotted path (`notiInfo.setting`).** On a row that has no such scalar yet, the write goes into a JSON object
  that is not there and stores nothing, while the search trigger makes `modifiedCount` answer 1 or more. That is how registered
  device tokens used to disappear without a word. Always write the whole object.
- The parent field (`user.notiInfo`) needs a default for the scalar to exist. A row from before that default stores nothing, and
  its first write makes the object.
