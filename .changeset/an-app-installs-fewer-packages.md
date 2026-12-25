---
"akanjs": patch
---

`libs/util` empties a CloudFront cache with a request it signs itself, in place of `@aws-sdk/client-cloudfront`: 33 packages
and 17 MB less for an app with `util`. `ObjectStorageApi.invalidateObjects` is called as before. A refusal is now
`util.error.storageRequestFailed` with CloudFront's status and code, like the storage's other requests.

**If your workspace holds a copy of `libs/util`**, nothing changes until you take the new one. Then run
`bun remove @aws-sdk/client-cloudfront`, unless your own code imports it.
