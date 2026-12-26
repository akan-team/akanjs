---
"akanjs": patch
---

A page that cleans its own address keeps its place. In a CSR app, `router.replace(sameHref, { shallow: true })` made
while the page's or its layout's guard was still waiting for an answer was taken for that guard's redirect: the page was
dropped and drawn anew, with its scroll place and whatever its components held gone. Such a rewrite is no refusal now,
and a guard that does refuse afterwards still sends the visitor on. The same rewrite, made while another page the
visitor pressed was on its way, called that page off. It opens now, in an SSR app too.

A deep link opens the page it names, whatever the `stackOn` page under it does. The pages under it were opened first,
450 ms apart, and one that leaves by itself, with a `router.replace` as soon as `usePageActivity()` says `current`, could
win over the page the visitor had tapped a notification for, or keep it from being asked for at all. In a CSR app the
link is one move now: the page it names opens, and a page under it is drawn once the visitor goes back to it, by a
swipe, a back button or `router.back()`. It is `current` from then on and may leave then.

A move the visitor presses while another page slides in is kept until that slide ends, also when the page sliding in
moves on by itself meanwhile. Of two presses the later one wins, as before.

API-compatible: `RouterInstance` has one more optional member, `laysUnder`, for the framework's own router.
