---
"akanjs": patch
---

In `libs/shared` and `libs/util`, an upload that fails says so at once, and a long one no longer fills the server's
memory.

- When storage refuses the bytes or the connection to it breaks, the file turns `failed` right away. It stayed
  `uploading` for fifteen minutes, and the screen waited two.
- An upload to S3, R2 or MinIO is read only as fast as storage takes it, and one that breaks off is aborted there. Before,
  the whole body was held in memory and a half upload could stay in the bucket.
- A file removed while its bytes were on their way leaves no object behind, and a local file whose source broke off is
  deleted.
- Progress is saved once a second at most, instead of for every chunk.
- `addFileFromUri` with a `data:` address no longer stores the whole file a second time in the row's `origin`.
- `addFileUntilActive` rides out up to four missed reads in a row, so a short loss of network does not fail an upload.
- `getDataSize` finds an object on R2 also when a longer key, such as `a.json.sig` beside `a.json`, is listed first.

API-compatible: `UploadFromStreamRequest` takes an optional `uploadFail(error)`, `uploadSuccess` may return a promise, and
`uploadDataFromStream` answers a promise that ends once either was called.
