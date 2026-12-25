---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

API-compatible: A client file no longer loads another one for nothing. Where the minifier had called a variable `as`, the word in `import { useState as s } from "react"` was taken for a use of it, so each file importing from an outside package kept its import of the file that variable came from. In one large app 21 files asked for a file of 210 KB this way.
