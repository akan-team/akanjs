---
"@akanjs/cli": patch
---

`akan test <target> --timeout <ms>` sets how long one test may take, for a CI machine too slow for the default. A test
that names its own limit keeps it.
