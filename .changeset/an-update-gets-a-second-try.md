---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/cli": patch
---

**An app closed in its first moments no longer loses an update for good.** A new web bundle on a phone, or a new release of
a desktop app, runs on trial until its first page is up. An app that was closed, or ended by the system, before that counted
as a bundle that does not start: the next start put the old one back and never took the new one again. It now runs on trial
again, and is given up after three starts that never confirmed it. A page that stays without an answer for
`updates.readyTimeout` is still given up at once.

On a phone `updates.readyTimeout` counts only while the app is in front, and a page that loads again goes on with what is
left. A phone or desktop app has this from its next build, and a bundle it already refused stays refused.
