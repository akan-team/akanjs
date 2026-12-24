---
"akanjs": patch
---

On the web, `router.replace` asked while a `router.push` is still loading now stacks one entry in that push's place. It wrote over the entry of the page the push was made from, so Back skipped that page or left the app. A replace that rewrites the address of the page on screen still stacks nothing, and the native stack did this already.
