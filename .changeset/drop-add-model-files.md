---
"akanjs": patch
"@akanjs/devkit": patch
---

`fetch.add<Model>Files` is gone, and `modelNames(...).addModelFiles` with it. `fetch.uploadFiles` is the one upload call, and the forms' upload actions work as before, including where an app has its own `uploadFiles` endpoint.

API-breaking: write `fetch.uploadFiles(fileList, "<model>", parentId?, option?)` where you wrote `fetch.add<Model>Files(fileList, parentId?, option?)`.
