---
"akanjs": patch
---

A deep link opens its page although the page on screen leaves by itself just then. An index page that sends a wide
screen elsewhere, with a `router.replace` in an effect or in its guard, called off the link that had just started or
woken the app, and the page the visitor had tapped for never came. The link's page opens now, and the `replace` is made
once the visitor goes back. A page that was not drawn yet as the link came is drawn then too: until then it shows its
loading view.

A `router.replace` does not always say which page asked for it. One that does not, made while the link's page is still
loading out of sight, starts that page once more: its guards, its layouts and its render are asked again, and if one of
them sends the visitor elsewhere, they go there. A press, a back and a `router.redirect` are followed at once, as before.
So is such a `replace` made once the link's page can be seen, as it is then taken for that page's own.

In an SSR app that opens a deep link itself, a `replace` nobody pressed no longer stops the link's page on its way either.
It is made if that page is refused.
