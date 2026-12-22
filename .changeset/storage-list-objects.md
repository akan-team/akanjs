---
"akanjs": patch
---

`@libs/util`'s `StorageApi` gains `listObjects(prefix?)`, which returns every object under the prefix, recursively, as `{ path, size, lastModified }`. The `path` is the argument `deleteDataByPath` takes, so an app can list its backups and delete the old ones by age without trimming the storage root off first.
