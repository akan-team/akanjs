---
"@akanjs/native": patch
---

An Android build now checks the SHA-256 of every pinned Maven library each time it uses one, not only when it downloads it. If a file in `~/.akan/native/maven` has changed, the build stops and names the file. The unpacked copies are compared with their archives as well and made again where they differ. The cache is now sorted by hash, so the first Android build after the upgrade downloads the libraries once more, and what older versions left in `maven/files` and `maven/unpacked` can be deleted once no app builds with them. A library that cannot be downloaded is named with its address.
