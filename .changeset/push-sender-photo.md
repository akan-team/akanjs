---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

A push can show the photo of the person it is from in place of the app icon, as messengers do: turn on
`native.ios.push.senderPhoto` and `native.android.push.senderPhoto`. Both are off by default and need a new store build.

On iOS the build adds a notification service extension, so a device build needs the Communication Notifications capability
on the app's App ID, and an App ID and a provisioning profile for `<appId>.notifications`. The profile is found by its bundle
id, among Xcode's or in the folder `AKAN_NATIVE_IOS_PROFILES` names.

Android and iOS keep who wrote until `push.unregister()`. Call it when a person signs out of an app with this on.

API-compatible: the new settings are optional.
