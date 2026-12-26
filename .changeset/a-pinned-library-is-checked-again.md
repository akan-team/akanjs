---
"@akanjs/native": patch
---

An Android build now checks the SHA-256 of every pinned Maven library each time it uses one, not only when it downloads it. If a file in `~/.akan/native/maven` has changed, the build stops and names the file. The unpacked copies are compared with their archives as well and made again where they differ. The cache is now sorted by hash. The first Android build after the upgrade takes over the files an older version left there when their hash is the pinned one, so it needs no network, and those folders can be deleted once no older version builds with them. A library that cannot be downloaded is named with its address.
