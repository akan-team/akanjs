---
"@akanjs/cli": patch
---

`akan agent install` no longer asks a coding agent to delete a module of yours that is called `task` or `noti`. The `AGENTS.md` it writes lists the samples of `akan create-workspace` under "Start Clean", as no part of your product and to be removed before real work begins, and it knew them by their paths alone. An app with its own `lib/task`, `lib/_noti`, `lib/__scalar/workHistory` or `page/task` got the same lines. A sample is now one only as long as it reads as it was made: changed once, it is yours. The landing page a new workspace starts with is named in that list again.
