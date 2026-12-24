---
"akanjs": minor
"@akanjs/devkit": minor
"@akanjs/native": minor
---

A push can show the photo of the person it is from in place of the app icon, as messengers do: turn on
`native.ios.push.senderPhoto` and `native.android.push.senderPhoto`. On iOS the build adds a notification service
extension, so a device build needs an App ID and a provisioning profile for `<appId>.notifications` and the
Communication Notifications capability on the app's own App ID.
