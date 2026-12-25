---
"akanjs": patch
---

An uploaded file is stored whole or not at all, and an argument that is no file or no base64 is refused.

- **Uploads to local disk.** A stream that breaks off, and a disk that fills up during `uploadDataFromLocal` or `copyData`,
  no longer leave a cut file under the key, or destroy the good file that was there: the bytes are written to a `.uploading`
  folder beside the stored files and moved to the key once they are all there. No listing shows that folder, and what a
  stopped server left in it for an hour goes with the next upload.
  `uploadDataFromStream` of the framework's `StorageAdaptor` calls the new `uploadFail(error)`; before, only a log line
  knew. Give it one that marks the record as failed, as the file guide in the docs now does.
- **`getDataList(prefix)`** answers the full address of each file, so `deleteData` deletes the file that was listed. It
  answered `/…/getBlob/a.txt` for `reports/a.txt`. It lists files only: a folder below the prefix is no longer in it, so ask
  for that folder by its own prefix. A clean-up that ran over a prefix and deleted nothing until now will delete.
  `ObjectStorageApi` of `libs/util` (S3, R2, MinIO) answers the same now. It answered the bare key of everything below the
  prefix, which `deleteData` refuses: for all levels, or the paths alone, ask `listObjects(prefix)`.
- **`deleteData`** of `BlobStorage` answers `false` when nothing was deleted. It always said `true`.
- **An `Upload` argument** that is missing or holds text answers 400, as every other argument does. The handler used to get
  `undefined` or the text, and the caller a 500. A `[Upload]` argument is `[]` when the form names no file, which is how the
  client's empty list arrives; `{ nullable: true }` keeps meaning that the file may be left out.
- **A `Binary` argument** that is not base64 is refused, on HTTP, a socket and `/mcp` alike. A data URL, the usual slip,
  was stored as other bytes: send what follows its comma. The URL-safe alphabet, a text without padding and one with line
  breaks are read as before. Text such as hex, which is also valid base64, cannot be told apart.
- **`incr` over a value that is no number** throws `cacheValueNotNumber` on the SQLite cache and leaves the value, as Redis
  does. It replaced the value with `1`. A number written as text still counts on.

**If your workspace holds copies of `libs/util` and `libs/shared`:** only `libs/util` changed. Take over
`srvkit/storageApi/blobStorageApi.ts` and `srvkit/storageApi/objectStorageApi.ts`. The first calls
`BlobStorage.writeWhole` and `copyWhole`, so the copy needs this version of `akanjs`; an older copy goes on working, with
the old faults.

**If you store on MinIO** (`service: "minio"`): the two stream uploads named an object by its file name alone, so two uploads
of one name overwrote each other, and nothing could be read by its path. They now store under `<app>/backend/<path>`, as
every other call and service does.

- What is stored already stays where it is and keeps its address. A row that saved the address goes on showing and
  deleting it, and nothing has to be moved for that. Save the address an upload answers; one put together from the file
  name is wrong for new uploads.
- By its path such an object was never readable, and it is not now. The short name is not tried on purpose: another path
  with the same file name may have written the object last. A `PrivFile` is read by its path alone, so one that was
  uploaded as a stream (`addPrivFileFromStream`) could not be read at all. To make it readable, move it once in the private
  bucket: `mc mv <alias>/<bucket>/<id>.<ext> <alias>/<bucket>/<app>/backend/<privatePath>`. The row's `privatePath` ends
  with that same name.
- If a bucket policy or a proxy opens only the top level of the bucket, open `<app>/backend/` too.

API-compatible: `UploadFromStreamRequest` takes an optional `uploadFail`, and `BlobStorage.writeWhole` and
`BlobStorage.copyWhole` are new.
