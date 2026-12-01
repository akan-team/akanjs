---
"akanjs": patch
---

`native.desktop.infoPlist` (and a target's `desktop.infoPlist`) in `akan.config.ts` is accepted. 3.4.0-rc.2 typed and built it but refused it as "not a native setting", because the list of known desktop settings had no `infoPlist`. As a result, an app could not put its own-language camera and microphone texts into a macOS desktop build. A test now fails when a native setting the config types declare is missing from the known-settings lists.

Upgrading needs no step.
