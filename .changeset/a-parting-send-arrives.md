---
"akanjs": patch
---

`fetch.saveDraft(draft, { keepalive: true })` arrives though its page is gone. A mutation sent as the tab closes or the
page is left, a draft or a read mark, is dropped by the browser if its connection is not open yet: with one that takes
300 ms to open, 1 of 24 arrived in Chromium, and all 24 with the option. A browser carries 64 KB of these at once, so one
past that goes as any other call does, and so does one with a file; a query ignores the option.

API-compatible: `FetchPolicy` gains the optional `keepalive`.
