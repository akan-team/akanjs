---
"akanjs": patch
---

A link to a page that redirects to another port or scheme of the app's own host, `router.redirect(url, { external: true })`,
leaves for that address now. It showed the app's own "not found" page before, though the same page opened by its address
redirected as it should. A redirect to another host name worked, and costs one request less. In a CSR app, Back from another
site that answers fast leads to the page with the link, and no longer to the one before it.

API-compatible: nothing was added or removed.
