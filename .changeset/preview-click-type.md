---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan preview` can act on a page before it reports on it: `--click <selector>` and `--type '<selector>=<text>'` run in the order given, on both the webkit and chrome engines. A step whose element is missing, hidden, disabled or covered within `--timeout` fails the page and names it, and errors a step causes are reported like errors on load.
