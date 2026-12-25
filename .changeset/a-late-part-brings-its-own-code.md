---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A part a page opens later, through `lazy()` or an `import()`, brings its own code and little else. `akan build` joins
small client files to save requests. It knew which pages may load a file later, but not that a page opens one part at a
time: a file one part needs was joined with the code of every other part the page could open some day, as if that cost
nothing.

- In a large app of 94 pages the first page of a visitor loads 299 KB of JavaScript in 30 files, where it loaded 391 KB
  in 42; the sign-in page 382 KB, where it loaded 416. The pages of a member load up to 23 KB less, in 6 to 11 more files.
- A part may bring unused code of up to 5% of the page's own, as a page's start may, and half of what the part itself
  loads.
