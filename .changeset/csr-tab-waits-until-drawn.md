---
"akanjs": patch
---

A page switched in place (a tab bar's tab) now stays out of sight until it is drawn, up to 2s instead of 300ms. A tab under an async layout often drew past 300ms on a phone (a first visit, a page let go on a memory warning, the first turns after a reload), and the screen turned to the layout's loading fallback for a moment and back: a whole-screen flash when that fallback is a bare shell. The tab bar already marks the press from the pending move, so the page on screen now stays until the next one is ready; only a page that never draws swaps in with its fallbacks after 2s.
