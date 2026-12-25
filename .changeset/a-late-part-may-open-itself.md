---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

API-compatible: `akan build` no longer stops with `still loads …, which is not written` where a part opened with `import()` holds code that opens the same part again, such as a thread that opens a reply in a thread.
