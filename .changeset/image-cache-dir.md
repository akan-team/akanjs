---
"akanjs": patch
---

`AKAN_IMAGE_CACHE_DIR` sets where optimized images are cached, so replicas can share a mounted folder and keep it
across deploys; unset, the cache stays in the build artifact folder. Entries are renamed into place and verified on
read, a local image is keyed by its content instead of its modification time, and a failed cache write no longer fails
the request. Entries cached by an earlier version are encoded again once. The Helm chart in `infra/` turns the shared
folder on with `storage.imageCache: true` (off by default).
