---
"akanjs": patch
---

The packages under Akan are at their newest small versions. Four of them show in an app:

- A fallback font is looked up under every name a system gives it (`Arial`, `Arial Regular`, `ArialMT`), and
  Liberation Sans is among them. A text keeps its lines on Linux too while its own font still loads.
- `cn("overflow-auto", "truncate")` gives `truncate`. A `truncate` that comes later now takes away an earlier
  `overflow-*` or `whitespace-*`; before, both stayed. Put the class that shall win last.
- Tailwind CSS 4.3.5 writes nothing for a class whose modifier never did anything, such as `rounded-sm/[5]` or
  `shadow-sm/foo`: take the modifier off. `text-[10dvmin]` is a font size now, no longer a color.
- Chart.js 4.6 draws the gap between the pieces of a pie or doughnut chart with `spacing` evenly.
