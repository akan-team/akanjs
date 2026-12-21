---
"@akanjs/devkit": patch
---

`akan sync` warns when a folder or file directly inside a layer (`common/`, `webkit/`, `srvkit/`, `ui/`, `plugin/`) is ignored by git. A folder named `srvkit/local/` matched the workspace `.gitignore`'s `local`, so it was never committed and went missing in every other checkout, with no word from sync. The warning names the path and is only a warning, since a workspace may ignore a folder on purpose. The generated layer `index.ts` is not checked, and outside a git repository nothing is reported.
