---
"@akanjs/code": patch
---

fix(code): a compiled `akan-office` sees images on a machine other than the one that built it

`bun build --compile` bakes the build machine's absolute path to the image codec's wasm (`photon_rs_bg.wasm`) into
the binary. Wherever that path was missing, or under a folder the account could not enter, the codec did not load,
and every image the agent opened reached the model only as "[Image omitted: could not be resized below the inline
image size limit.]", even on a model that sees images. The wasm is now compiled into the binary, and a failed read of
that file falls back to the embedded copy. Nothing needs to sit next to the executable.

Upgrade: rebuild the binary. A `photon_rs_bg.wasm` copied next to it as a workaround is no longer needed.
