---
"@akanjs/devkit": patch
---

The page worker of a built app is 9 KB smaller. It carried the checks of a model's declaration, which the server has run
on the same models before it starts the worker, and one that only a server's start asks for. `akan start` keeps them in
both.
