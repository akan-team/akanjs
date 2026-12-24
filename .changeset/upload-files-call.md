---
"akanjs": patch
"@akanjs/devkit": patch
---

`fetch.uploadFiles(fileList, type, parentId?, option?)` uploads through the endpoint marked `fileUpload: true`, `type` being the model's name. An app endpoint named `uploadFiles` keeps that name.

Upgrade: the upload controls in `libs/shared/ui` call it, so take them together with this `akanjs` version.

API-compatible: `uploadFiles` is added to a fetch only where no endpoint of the app already has that name.
