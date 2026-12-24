---
"akanjs": patch
---

A page of a CSR app always ends drawn or on an error page, whatever its guards do and in whatever order the visitor
moves. A redirect returns in the app, where it throws on the server, and several guards run at once, so a second
redirect, one of a page already left, or one asked for by a failed request while the next page loaded could leave the
visitor on a white screen or going back and forth without end.

- The first `router.redirect()` or `router.notFound()` of a guard or an async render is made at once and counts, as on
  the server. One it asks for later, and one of a page the visitor has left, is dropped with a warning.
- A page is only taken for refused once the visitor has left it. While they stay, or are led back, its guards are asked
  again.
- A press on a `Link` or a `Link.Back` is known not to be a guard's. A tab pressed, passed over and pressed again while
  its guards run draws after one ask; brought back by a `router` call of the app's own, it is asked once more.
- A redirect back to the page on screen drops the page that was on its way.
- Twenty pages in a row that each redirect to the next end on an error page (`redirectCircle`), as a browser ends such
  a round. A tap or a key starts the count over.
- A guard or render that has not answered for a minute shows the error page with its "Try again" button. Its answer
  still opens the page if it comes later.
- An error no boundary of the app caught costs the page it came from, not the whole app. One above every page, or a
  start that failed, shows the same error page in place of a blank document.
- The browser's Back pressed while `router.back()` plays its transition takes one page off, not two, and its Forward
  pressed while its Back plays one ends on the page the address names.
- A root layout that redirects on a refresh keeps what it last drew instead of taking the app away.

API-compatible: `RouterInstance` has two optional members, `noteMove` and `makeRedirect`, which the CSR app's own router
hands over. A router instance without them makes every redirect as it is asked for.
