---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

A new workspace installs fewer packages: 204 instead of 255 without a library, 868 instead of 939 with `util` and `shared`.

- `akan create-workspace` leaves out `webpack` and what only it needs. React's server renderer names it as a peer for a
  bundler plugin Akan does not load; an image has left it out before. An app that depends on `webpack` itself gets it.
  `akan update` keeps it out of such a workspace and changes nothing in one that has it.
- `libs/util` empties a CloudFront cache with a request it signs itself, in place of `@aws-sdk/client-cloudfront`.
  `ObjectStorageApi.invalidateObjects` is called as before. A refusal is now `util.error.storageRequestFailed` with
  CloudFront's status and code, like the storage's other requests.

**If your workspace holds a copy of `libs/util`**, nothing changes until you take the new one. Then run
`bun remove @aws-sdk/client-cloudfront`, unless your own code imports it.
