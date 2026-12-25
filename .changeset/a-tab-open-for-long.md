---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A web page that stays open keeps reporting its errors, and a web app served as CSR opens its pages after a deploy.

- With `option.setClientReport` on, the server takes a page's reports for 30 to 60 minutes after the page was opened. A
  tab open for longer, which is what a dashboard is, went on sending them and every one was dropped without a trace. The
  server now answers a report whose id is too old, or was signed before a restart, with the next id, and the page sends
  the report again with it. Only a page of the app's own origin, or a native app's, gets one, and each answer counts
  against `perAddress` as a report does.
- A page sent five errors in its whole life, however long it lived and however many pages were visited in it. It now
  sends up to five different ones each half hour, and the server holds it to five per id.
- With `AKAN_SSR=false AKAN_CSR=true` no page reported anything. A web page booted as CSR now sends what its window
  hears, what an error boundary caught, and what a page or a layout threw while it was drawn, each with its route. A
  failure the server answered with (an `Err`) is not sent: the page words it.
- A CSR tab that was open over a deploy showed "could not load" for each page it had not visited yet, and "Try again"
  asked for the same missing file. When the server says a page's script is gone, the tab now loads that address as a
  document, once per script and tab. A line that is down keeps the notice and its "Try again", and a phone or desktop
  app, whose scripts are its own, never does it.
