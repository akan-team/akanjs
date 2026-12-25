---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan build` packs client files and stylesheets at Brotli's top quality, as it already did dictionaries, so a page's
first visit downloads about 6% less JavaScript. With Bun 1.5 this costs a build about 0.1 seconds. An
`akan.budget.json` recorded before this holds the larger sizes: run `akan build <app> --update-budget` once to lower
its entries. That option never raises one: where a page grew, as pages share files now, `--raise-budget` writes its size.
