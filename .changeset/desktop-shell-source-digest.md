---
"akanjs": patch
---

fix(native): a desktop build rebuilds the native shell after an akanjs upgrade, even in a kept cargo target folder

npm gives every packaged file the same fixed modification time and the shell crate's version never changes, so cargo
found the previous release's build fresh and a dev or release build ran the old shell under the new page code. The CLI
now builds the shell with `cargo rustc` and a digest of its sources as a compiler argument, which cargo's fingerprint
includes, so a new release's sources rebuild the shell whatever their mtimes and whichever release built the folder.
