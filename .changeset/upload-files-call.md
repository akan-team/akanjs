---
"akanjs": patch
"@akanjs/devkit": patch
---

`fetch.uploadFiles(fileList, type, parentId?, option?)` uploads through the endpoint marked `fileUpload: true`, `type` being the model's name. `fetch.add<Model>Files` is deprecated and calls it. An app endpoint named `uploadFiles` keeps that name.

Upgrade: write `fetch.uploadFiles(fileList, "<model>", parentId)` where you wrote `fetch.add<Model>Files(fileList, parentId)`; the upload controls in `libs/shared/ui` call it, so take them together with this `akanjs` version.

API-compatible: `add<Model>Files` keeps its name and parameters, and `uploadFiles` is added to a fetch only where no endpoint of the app already has that name.
