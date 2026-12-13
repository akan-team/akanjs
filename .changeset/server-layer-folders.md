---
"akanjs": minor
"@akanjs/devkit": minor
---

The files of `akanjs/server` are now grouped by where they run: `server/browser/` holds the browser's RSC navigation
client, `server/worker/` the RSC worker, `server/web/` the host web server and its side of the worker, and
`server/shared/` the contracts more than one of them reads. Every `akanjs/server/...` subpath in the package's
`exports` still resolves; `akanjs/server/rsc-worker` now points at `server/worker/rscWorker.tsx`. No subpath was
removed. A deep import of a moved file by its old path, which `exports` never offered, has to name the new folder.

The client reference id of the segment outlet is now `pkgs/akanjs/server/browser/rscSegmentOutlet.tsx`, and devkit
builds the runtime client entries from `server/browser/`, so `akanjs` and `@akanjs/devkit` are upgraded together.

`akanjs/common` exports `replicaIdxOf(value)`, which reads an `AKAN_REPLICA_IDX` value as a whole number or `null`.
The solid queue's worker id and the solid pub/sub's server id now read the replica index through it, so a malformed
value counts as replica 0 instead of being copied into the id.
