---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan verify` no longer warns of the line that `add-mutation` writes itself. The workflow puts `// any → archived.` over
the new method, and the check of comments took a state transition only without the full stop at its end.
