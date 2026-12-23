---
"akanjs": patch
---

A page with a slow streamed section (`<Suspense>`, `Load.Stream`, a `.loading()` level) is live as soon as the rest of
it has arrived. Until now the browser code started after the last section, so one that took four seconds kept every
button, field and link handler of the page dead for four seconds. The section itself goes live when it comes, and a
page without one is unchanged. A redirect such a section raises is followed at once, unless the visitor has already
left the page.
