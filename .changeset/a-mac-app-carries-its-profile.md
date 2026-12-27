---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

A signed Mac app can carry a provisioning profile. Name the `.provisionprofile` in `native.desktop.provisioningProfile`,
and `akan build-desktop --sign true` puts it into the app, together with the app id and the team it stands for. macOS
asks for one before an app may use an entitlement such as a shared keychain group or an iCloud container.

The build refuses a profile that is for another app, has expired, leaves out the signing certificate or does not allow
one of `native.desktop.entitlements`, and names every reason. It also refuses such an entitlement without a profile:
that build used to succeed, and macOS then closed the app as it started. A build without `--sign` leaves both out.

API-compatible: only a new setting.
