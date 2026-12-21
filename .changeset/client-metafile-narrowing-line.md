---
"@akanjs/devkit": minor
---

`AKAN_BUILD_METAFILE=1 akan build` now also writes the client bundles' metafiles, `client.json` and `client-ssr.json`, beside the backend ones in `local/build-meta/<app>/`. `akan quality runtime` names the line of an object module that keeps its import whole, as `ui/Live/index.tsx:42 reexport keeps Live whole`, in the text and as `objectLine` in `--format json`.
