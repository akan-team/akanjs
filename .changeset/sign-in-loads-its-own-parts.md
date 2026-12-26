---
"akanjs": patch
---

In an app with `libs/shared`, a page that shows the signed-in member or a sign-in form no longer loads the code and texts
of every module. In a new workspace with the sign-in pages of the docs, the script of `/signin` went from 324 to 260 KB
(Brotli) and that of `/signup` from 321 to 245 KB. The user store of the library handed itself to a helper, and the build then loads everything to be safe.
`akan verify` named the line: `libs/shared/lib/user/user.store.ts`, `akan.runtime.whole`. The change comes with
`akan update-library shared`.
