---
"@akanjs/devkit": patch
---

`akan sync` removes a module's generated `index.ts` once none of its component files (`*.Template.tsx`, `*.Unit.tsx`, `*.Util.tsx`, `*.View.tsx`, `*.Zone.tsx`) is left. Before, a module whose component files were all deleted kept a barrel importing them, and typecheck failed until it was deleted by hand. The module's other files stay, and a hand-written `index.ts` is never touched.
