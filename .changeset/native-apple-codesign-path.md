---
"@akanjs/native": patch
---

The iOS and macOS builds sign with `/usr/bin/codesign`, as the release signing and the update pack already did, instead of the first `codesign` on `PATH`. A conda environment ahead of `/usr/bin` carries sigtool's `codesign`, which refuses `--timestamp=none`, so `akan build-ios` and `akan start-ios` failed at signing there. `akan-native doctor` checks the same path.

The sample's self-test now checks bytes over the bridge on every platform: a binary file and a text with a leading BOM round trip through the filesystem plugin, the filesystem, file-picker, http and sqlite plugins refuse malformed base64 with `INVALID_ARGS`, an http response read as base64 matches its text when `PUBLIC_SELFTEST_NETWORK` is on, and `forServer` file picking is allowed on desktop and refused elsewhere.
