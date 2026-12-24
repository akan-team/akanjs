---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

Under `clientRuntime: "route"` a page's dictionary files hold the texts of what it loads late too. The build did not
follow an `import()` to its file on Bun 1.5, so a text only a `lazy` piece shows stood on screen as its key, such as
`report.title`, until its file came.
