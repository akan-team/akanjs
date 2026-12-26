---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

A Mac app that lists `location` in `native.permissions` reads the location.

- `useGeoLocation` and the `geolocation` plugin answer on macOS as on iOS, one position or a watch, after the system has
  asked once. They were `UNSUPPORTED` there.
- macOS shows the text the app gives for its location on iOS. An app that does not list `location` carries neither the
  text nor the entitlement.
