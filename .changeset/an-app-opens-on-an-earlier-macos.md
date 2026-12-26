---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

A Mac app you build opens on macOS 15.4 and later. It needed macOS 26 until now, though nothing in it did.

- 15.4 is the first macOS with the WebKit of iOS 18.4, so a page meets no older engine in the Mac app than on the phone.
  Apps are still for Apple silicon only.
- An app somebody has installed takes the new release as any other. A Mac app's release now says which macOS it opens on,
  and an app on an earlier macOS is not offered it until that Mac is updated.
- `build-desktop` warns about a server addon or a `bin` program that is built for a later macOS than 15.4. A compiler
  takes the version of the Mac it runs on unless it is told another: build yours with `MACOSX_DEPLOYMENT_TARGET=15.4`.
- On a Mac, `device.getInfo().webViewVersion` names the engine your pages run in: macOS's own WebKit. It named the
  installed Safari, which can be newer than that, and was empty for some copies of Safari.

API-compatible: `UpdateManifest` gains the optional `minimumOs`; a manifest without it is read as before.
