---
"akanjs": patch
---

`AKAN_NATIVE_IOS_PROFILES` names a folder of provisioning profiles, relative to the app folder, for a machine that builds
iPhone apps. The app and each of its extensions find theirs there by bundle id, instead of in Xcode's folders.
`AKAN_NATIVE_IOS_PROFILE` and `AKAN_NATIVE_IOS_WIDGETS_PROFILE` still name one file each, and win over the folder.

An app with widgets that lacks a profile is refused with every App ID it needs and their capabilities, so that all of them
are made in one go. The refusal for the widgets now names their own variable; it named the app's.

The widget extension is built by a general builder for iOS app extensions. What it writes and how it is signed is the same.

API-compatible: `IosSigning` of `akanjs/native/api` gets the optional field `provisioningProfiles`.
