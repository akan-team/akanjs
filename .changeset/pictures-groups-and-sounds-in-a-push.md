---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

A push shows its picture on an iPhone, and in an Android app that is open. An iPhone showed the text alone until now, and
Android showed the picture only while the app was away. `push()` takes three new values:

- `image`: a `File` or `PrivFile` your server stores, or its id. A private picture goes out under an address that needs no
  sign-in and ends with `expireAt`, or after a day. `imageUrl` stays for a public picture.
- `group`: pushes of one group stand together in the tray.
- `sound`: one of the app's own sounds, which `native.sounds` lists as `.wav` files.

On an iPhone the picture needs a new store build with an App ID and a profile for `<appId>.notifications`. Without them the
build warns and goes on, and such an app shows its pushes without pictures. `native.ios.push.pictures: false` leaves the
extension out, and `true` stops a build that lacks its profile. An installed app from before this gets every push as it did.

API-compatible: every new value is optional, and a push without them stays as it was.
