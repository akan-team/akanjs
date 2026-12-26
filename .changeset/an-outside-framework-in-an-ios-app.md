---
"@akanjs/native": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
"akanjs": patch
---

An app's own native plugin can bring another company's framework to iOS:

- `akan add-native-library https://github.com/example/maps-ios@3.2.0 myapp --plugin maps --product Maps` takes a Swift package made of finished frameworks, and the address of an XCFramework's `.zip` is taken too. A plugin without Swift or Kotlin code yet gets the file to write it in.
- `akan lock-native` pins each package's commit, the SHA-256 of every binary and who signed it. A framework that another company signed than the locked one needs `--accept-signer`. This part needs a Mac with Xcode; elsewhere it stays as it is, and the command says what is missing.
- The build checks every file against the lock, links static frameworks into the app and puts dynamic ones beside it, signed with the app's identity. The vendors' privacy manifests and resources come along.
- A lib's plugin with such a framework ships in an iOS app that names it in `native.plugins`, as with Android's libraries.
- A framework without a part for the simulator on Apple silicon is left out there, and its plugin answers `UNSUPPORTED`.

API-compatible: `ios.swiftPackages` and `ios.xcframeworks` in `native-plugin.json` are new optional settings.
