---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A font can be split so that a page first fetches the letters it is likely to show. With `split: "auto"` and
`subsets: ["latin", "ks-x-1001"]` in `.fonts([...])`, each file becomes two: the first holds Latin, the letters found in
the app's own source, those in `subsetText` / `subsetFiles` and the few a browser draws by itself, such as the `…` of a
text cut short, and is the only one preloaded; the second holds the rest of `subsets`, and a browser fetches it once a
page shows one of its letters. The build writes the `unicode-range` of both, and warns where nothing is left to split.

A variable font declared with a weight range, as in `weight: "400 700"`, has its weight axis cut to that range, so its file no longer carries weights the app never declared. When a subset would lose the font's weights, the build keeps the whole axis, or serves the whole file, and warns with the font's name. `subset: false` on a variable font also keeps its weights now; before, the served file held one weight.

API-compatible: `ReactFont.split`, `CssAsset.splitFontSrcs` and `AkanRequestStore.splitFontSrcs` are optional, and the two request functions are new, so existing code keeps compiling.
