---
"akanjs": patch
---

A layout that keeps (`pageConfig.keep`) stays one instance when the page in front differs in a query the layout declares with `.search()`: its render runs again in place with that query, keeping what it drew until the new render settles, as a web page's layout does. It was keyed by its declared query, so opening a window by its query (`?app=calendar`), or turning to a tab without it, drew the layout and every page under it afresh: a whole-screen redraw and a lost scroll and state under it. A param the layout declares still keeps an instance per value.
