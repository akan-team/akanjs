---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Under `akan start`, a module that comes with a checkout or a pull is told in the terminal a moment after its files are
there: which files are in no generated list of the app or the lib, and to run `akan sync <app>`. The app used to run on
as if the module did not exist, and the first sign was a request that failed. A pull made while the dev server rests, after
five minutes without a save, is told as that pull wakes it.

Editing a query or a sort of a filter in a `*.document.ts` now reaches the open page. It loads again with the new
signals, as after a save of a `*.signal.ts`, so a new sort is in the list's sort menu at once. Until now the browser kept
the old ones until a signal file was saved. Any other save of a document file restarts the server alone, as before.
