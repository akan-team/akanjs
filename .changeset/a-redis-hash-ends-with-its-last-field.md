---
"akanjs": patch
---

On Redis, a hash written with `expireAt` (`cache.hset`, `hsetIfAbsent`, `hincr` and a `memory(Map)`) ends with the last
of its fields. The expiry was kept beside the hash and looked at only when the same key was used again, so a key used
once, such as one named by a token, stayed for good. A hash with a field that has no expiry stays, as before.

API-compatible: nothing changes for an app. Hashes left by an earlier release end once they are written or listed again. While servers
of both releases run, one of the earlier release that adds a later field does not move the end the newer one set.
