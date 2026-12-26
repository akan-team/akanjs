---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan build` tells what a page opens by itself apart from what it loads first. The table of route sizes gets a second
number, `akan.budget.json` a second section (`routeOpenedJsBrotliKB`) and `.akan/cache/route-files.json` a second list
(`opened`): the files a page fetches with `import()` once it has started, with the ones they import. A late part drawn at
once and what an effect loads count; a part behind a condition or an event handler does not.

An `akan.budget.json` recorded before keeps working and is checked for what it holds. `--update-budget` adds the section,
and from then on a route that opens more than its entry fails `--check-budget`.
