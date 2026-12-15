---
"akanjs": patch
---

`usePageLocation()` on an SSR page keeps a shallow change's query while the next page loads. Since 3.5.0-rc.9 a
press dropped it: a page opened at `?root=home` that a shallow push moved to `?root=home&path=a` read `?root=home`
again from the press until the next page drew. The RSC client now records the query a shallow push, replace or back
writes over the page on screen, and clears it in the transition that commits the next page. So the page leaving keeps
the query it shows, the next page draws with its own, and a component mounted while the page loads reads the same.
An SSR page's query no longer reads the store at all: `st.use.searchParams()` still moves at the press.

**Upgrading.** No code change is needed.
