---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`split: "auto"` cuts a font by a fixed list of letters instead of the letters in the app's own source, and into more
than two files. The first, the only one preloaded, holds Latin, the 1,200 most common Hangul letters, single jamo and
common symbols. The rest of `subsets` is cut into the next 400 Hangul letters, the other Hangul, symbols, kana with
full-width forms, and Han letters 500 at a time, and a browser fetches a file once a page shows one of its letters.

A change of the app's text no longer renames a file, so a returning visitor keeps the ones already downloaded. Letters
in `subsetText` and `subsetFiles`, and the app's own where `subsets` has `"auto"`, still join the first file.
