---
"@akanjs/devkit": patch
---

The build of a phone or desktop app, of a web app served as CSR, and of an MCP App view takes only the exports in use
from a file of your app or library, as the build of server-rendered pages does. A page that draws one zone of a module
used to bring the module's other zones with it, and what those import.

- The sample app reads 1,076 KB as it opens, down from 1,175 KB.
- A package you list in `barrelImports` is now read by name in these builds too.
- An export that no page uses is not in the app, and what only that export imports does not run. A file that does
  something as it loads stays whole.
- `akan start` still loads whole files on the phone, so try the app once from a build.
