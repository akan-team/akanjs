---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

API-compatible: `akan build` notices when a page would not load a store or another runtime piece that one of its components needs, also where the component's file was cut into parts or the piece is imported through a file that only re-exports. It then says which component lacks which piece, and builds every page with the whole client runtime, which works, instead of shipping the broken page. Before, it looked only at what a part imports by itself, not at what the rest of its file imports for it.
