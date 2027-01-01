---
"akanjs": patch
---

A page that was open over a deploy says "A new version is available." with its refresh button where it calls an endpoint, or joins a live list, that the newer server no longer has, or leaves out an argument that is required since. It said "That did not work. Please try again." at every press before. What was typed stays until the person refreshes. Where a refresh brings the same page again, from a cache or from a server the deploy has not reached, the old words stand for five minutes, so nobody is asked to refresh in vain at each press. `.notices({ newVersion: "never" })` keeps the old words for good, and so does an installed app, whose files are its own.

API-compatible: `SignalFailure`, which is internal, gains a field and a method, and its bodies an optional `builtAt`.
