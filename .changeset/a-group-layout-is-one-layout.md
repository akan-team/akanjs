---
"akanjs": patch
---

Pages under the layout of one route group are siblings whatever the first word of their address. `/room/a` and `/hall`,
both under `page/(work)/_layout.tsx`, counted as under two layouts, because the layout went by the first word of each
page. A move between them with `rscPatchHeadSafe: true` now draws the page alone. Two groups' layouts at the same
address are told apart from the start.
