---
"akanjs": patch
---

In the browser build, a `Link` to a section such as `href="#usage"` keeps the address's query, as it does on a rendered
page. `/orders?tab=open` became `/orders#usage`, and the page went back to its first tab.
