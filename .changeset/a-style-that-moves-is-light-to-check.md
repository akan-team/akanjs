---
"akanjs": patch
---

The framework's own code is lighter to typecheck. Wherever it merged two styles of a page that moves, the type checker worked out every CSS property an animated element takes. In the app we measure with, that was over a quarter of all type instantiations: they fall from 946,133 to 668,295. Nothing looks or behaves differently.

API-compatible: `AnimatedDivProps` is written another way and is the same type.
