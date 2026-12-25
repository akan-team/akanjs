---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

Under `clientRuntime: "route"` a file loaded with `import()` or `lazy` brings the modules it names, and its page the
texts of those. On Bun 1.5 the build did not see such a file when it planned the pages, so the file loaded every
module's code, and since late files count for a page's texts, the page got the labels of every module. A late file that
needs every module loads them when it is asked for, and the page asking for it still loads per module.
