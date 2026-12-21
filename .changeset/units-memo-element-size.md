---
"akanjs": minor
---

`Load.Units` keeps the list it hands to `renderList` and its pager props across renders while the store list, `filter`, `sort` and `reverse` are unchanged, so memoised children no longer re-render with every parent render. `akanjs/webkit` adds `useElementSize`, which returns `{ ref, width, height }` for the element its `ref` is set on and reads `0` until the element is measured.
