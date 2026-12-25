---
"akanjs": patch
"@akanjs/devkit": patch
---

`persist(...)` state is what its name says: a value is still there at the next visit, and is one value for every open
tab. Its key held a mark of the tab, so each new tab started at the default and left a key behind for good. A tab open
across the upgrade keeps its own value when it is reloaded, also where a newer tab shows another; the next change in any
tab is every tab's. A new tab takes the value the earlier tabs kept when they all kept the same, else the default. The
old key of a tab goes once that tab has loaded and its value is shared. Keys of tabs that never come back stay in
`localStorage` until the site's data is cleared, and no new ones are added. A value that belongs to one person now meets
the next person to sign in on that browser: clear it at sign-out, or keep it on the server.

A list ends on the view asked for last. `setQueryArgsOf…`, `setPageOf…`, `setLimitOf…`, `setSortOf…` and `refresh…` moved
on from what the list showed, not from what had just been asked for: a filter typed and cleared before its answer stayed
on, a sort pressed while a filter loaded dropped the filter, and so did a live list reading itself again. Also in lists:

- a row can be selected after the filter changed; it failed with a `TypeError`
- a refresh of a loaded-more list of over 500 rows keeps them all, with one request for each 500
- a new page size keeps the first row that was on screen, instead of the page before it
- a filter object with another key, or a `Map` or `Set` with other entries, is another filter

A page no longer goes blank in a browser that refuses storage or cookies, as "Block all cookies" and a sandboxed frame
do. A new nickname, picture or role keeps a person's form drafts, agent transcript and, in an app, page stack. `search(…)`
state reads a value outside its enum, or a date that is none, as its default.

API-compatible: no declaration changes.
