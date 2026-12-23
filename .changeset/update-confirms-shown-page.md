---
"akanjs": patch
---

An app update is confirmed by the page its visitor lands on. When the first page redirected, or its guard sent the
visitor to sign in, the update was confirmed before that next page had loaded, so an update whose sign-in page throws
stayed. It is now rolled back. So is one whose page throws after its `export default`, and one whose first page never
finishes loading while another page opens.

A page that still waits on the network half a second after its modules loaded is confirmed by them alone, as before, so
an app closed during a slow first request keeps its update.
