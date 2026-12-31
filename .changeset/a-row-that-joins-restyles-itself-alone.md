---
"@akanjs/devkit": patch
---

An element that is added or taken away no longer makes Safari and an iOS or Mac app restyle everything beside it. Tailwind writes `divide-*` and `space-*` as `:where(& > :not(:last-child))`, which WebKit asks of every element on the page, so each append or removal restyled the whole subtree of the element before it: about 50 ms on a page of 4,000 elements. The build now writes the class first, and the rule means the same.
