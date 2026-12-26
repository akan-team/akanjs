---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A font can be split so that a page first fetches the letters it is likely to show. With `split: "auto"` and
`subsets: ["latin", "ks-x-1001"]` in `.fonts([...])`, the first file, the only one preloaded, holds Latin, the 1,200
most common Hangul letters, those of menus, dates, shops and settings among them, single jamo and common symbols. The
rest of `subsets` is cut into the next 400 Hangul letters, the other Hangul, symbols, kana with full-width forms, and
Han letters 500 at a time. A browser fetches one of those files once a page shows one of its letters. The build writes the `unicode-range` of each, and warns where nothing
is left to split.

The letters come from a fixed list and not from the app's source, so a change of the app's text renames no file and a
returning visitor keeps the ones already downloaded. Letters in `subsetText` and `subsetFiles`, and the app's own where
`subsets` has `"auto"`, join the first file.

A variable font declared with a weight range, as in `weight: "400 700"`, has its weight axis cut to that range, so its
file no longer carries weights the app never declared. When a subset would lose the font's weights, the build keeps the
whole axis, or serves the whole file, and warns with the font's name. `subset: false` on a variable font also keeps its
weights now; before, the served file held one weight.

API-compatible: `ReactFont.split`, `CssAsset.splitFontSrcs` and `AkanRequestStore.splitFontSrcs` are optional, and the
two request functions are new, so existing code keeps compiling.
