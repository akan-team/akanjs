---
"@akanjs/devkit": patch
---

A font's declared `fallbacks` now reach its CSS variable. The variable lists, in order: the font itself, its metric-adjusted fallback face, the declared fallbacks, then a generic family for its `category` (`sans-serif` when none is set). Before, it listed only the font and the fallback face. A declared fallback capsize has no metrics for, such as Apple SD Gothic Neo or Malgun Gothic, then appeared nowhere, so text before the font loads or a letter outside the subset fell to the browser's default. When no fallback face can be made, the variable no longer names one. Font caches from before rebuild once.
