---
"akanjs": patch
---

A page can be left alone too where a head has a script or a style. A move to a page with `rscPatchHeadSafe: true` draws
that page alone and keeps the layouts on screen. That did not hold where a `.head()` of the page left, its own or that of
a layout, wrote a `<script>` or a `<style>`: the next page came whole, and its layouts read their data once more, on the
first move after a page load too. In a small app that move now brings 243 bytes instead of 7,164, and the layouts are not
drawn again.

The head still follows the page. An inline script runs once, with the document. A `<script async src>` that is new is
loaded. The JSON-LD and the styles of the layouts stay where the next page's layouts write the same, and are replaced
where they do not, with a page that comes whole. Those of a page's own `.head()` leave with it, and a move to such a page
brings it whole, as before.

API-compatible: `RouteHead` has one method more, and no name or option changed.
