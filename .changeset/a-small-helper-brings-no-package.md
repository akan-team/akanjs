---
"@akanjs/devkit": patch
---

A page no longer loads a package's whole file for a small helper that shares a client file with a user of that package.
Where the build joins small client files to save requests, it now counts what each asks of akanjs's own files, such as
`akanjs/store`, and of the other packages every page shares: two are joined only where no page, and no part a page opens
later, comes to load such a file that it did not load before.
