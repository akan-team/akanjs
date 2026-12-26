---
"akanjs": patch
"@akanjs/native": patch
---

A local notification can carry the buttons a push can: `localNotifications.schedule()` takes one set of them as `buttons`, and `group` keeps related ones together on phones and macOS. A button opens the app, and `action` says which one it was and what was typed, in the shape of a push's: `actionId`, `text` and `message`. A closed app that a button opened hears it once. iOS, Android, macOS and Windows let the person type; Linux shows buttons where its desktop has them, without a field, and browsers show none. On Windows a notification with buttons holds about 1 KB of `data`.

API-compatible: the new fields are optional, and `action` keeps `id`, `title`, `body` and `data` beside the new ones.
