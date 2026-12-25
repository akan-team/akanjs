---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

API-compatible: A page no longer loses the store, or anything else a component needs loaded first, because some file is opened with `import()`. Where such a file took a small helper from the same chunk as a component of the page, the build counted it as one more page loading that component, and since it does not load the store itself, dropped "store first" for the real pages too: the page then said it could not be loaded, with `st.use.<name> is not a function` in the console. It went by which files happened to share a chunk, so an unrelated change could bring it or take it away. Builds since 4.0.1-rc.5 have it.
