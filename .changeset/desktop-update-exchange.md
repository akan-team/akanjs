---
"@akanjs/native": patch
---

A desktop update killed while it is put in place leaves an app that starts (#1296). On macOS and Linux the app folder
moved to `.previous` before the update moved in, so an app killed between the two was gone from its path and had to be
installed again; the same held for a release being rolled back. The two folders are now exchanged in one step, and the
next start finishes what a kill cut short, so a release on trial can still be rolled back. A file system without that
step (HFS+, NFS) keeps the two renames.
