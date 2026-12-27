---
"@akanjs/devkit": patch
---

A color pair that is hard to read is told once. A `:root` block inside `@media` or `@supports` that sets no color of its own made the theme check tell every weak pair a second time, under that block's name.
