---
"akanjs": patch
---

In an app, a press is no longer lost in the moment a redirect takes the page on screen away. If the handler of a `Link`,
a `router.push` or a `router.back()` also wrote the page's own address, as `router.replace("/list?tab=new",
{ shallow: true })` does, that address brought the page left back in place of the page pressed. It is now dropped with
its page.
