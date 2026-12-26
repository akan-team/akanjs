---
"akanjs": patch
"@akanjs/devkit": patch
---

`fetch.add<Model>Files` is gone, and `modelNames(...).addModelFiles` with it: `fetch.uploadFiles` is the one upload call.
A form's upload action works as before, also in an app with an endpoint of its own named `uploadFiles`. `akan verify`
warns of an upload sent while a page renders, which the client refuses, and leaves an upload control in `ui/` alone.

API-breaking: write `fetch.uploadFiles(fileList, "<model>", parentId?, option?)` where you wrote
`fetch.add<Model>Files(fileList, parentId?, option?)`. The upload controls of a `libs/shared` older than 4.0.1 call it
through a cast that no typecheck sees: run `akan update-library shared` as well.
