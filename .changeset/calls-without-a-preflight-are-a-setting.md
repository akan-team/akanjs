---
"akanjs": patch
---

A server takes calls without a CORS preflight only where it sets `setCrossSite({ enclosedCalls: true })`, and at an address
of their own. In 4.0.8-rc.0 every server took them, at each endpoint's own URL. A page of that version calls a later
server the usual way, with a preflight.

API-compatible: `setCrossSite` takes one more optional setting, `enclosedCalls`, so existing code keeps compiling.
`CrossSiteGuard`, which the framework alone uses, has two static methods more.
