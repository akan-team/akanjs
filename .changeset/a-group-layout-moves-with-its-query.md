---
"akanjs": patch
---

A layout directly under `page/`, or in a group there such as `page/(work)/_layout.tsx`, is drawn again when a
`.search()` or `.param()` value it declares changes. On a page with `rscPatchHeadSafe: true`, going from `/desk` to
`/desk?window=files` drew only the page and kept that layout as it was, so what the layout shows for `window` was the old
one. The build wraps these layouts in a module of its own, and what they declare was not read from it.

The same names decide which tracking parameters a cached page is kept by: a layout there that declares `utm_source` no
longer shows one visitor's value to the next.
