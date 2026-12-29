---
"akanjs": patch
---

In an app, a back that meets another move in the same moment leads to the right page. These went wrong:

- The browser went back to a page that redirects, and forward again before the slide had ended. The redirect took the
  place of the page gone forward to.
- The browser went forward again just as its back had landed, or while the app's own back took the same page away. The
  page could stay out of sight.
- A page being left by a back wrote its address after `setServerOrigin`. It came back in place of the page under it.
- During a back, a link led to a page that redirects to the page being left. If that page also called `router.replace`
  by itself, the page under was replaced.
- A handler called `router.back()` and then wrote the address with `shallow`, while the browser was coming back to the
  page. The back was not made.
- An address was written right after two `router.back()` a moment apart. It never reached the browser, yet
  `router.getPath()` told it until the next move.
- The app's back brought a page with `transition: "none"` to the front, and that page called `router.back()` in an
  effect as it was shown. That back was lost.

A page pressed while another slides in no longer shows an error where `setServerOrigin` opens a page that redirects in
the same moment.

With a navigation guard that answers later:

- A press that calls `router.push` and then `router.replace` ends as it does without a guard. The page it was pressed on
  was missing from the way back.
- An address the page writes by itself no longer calls off the browser's own back or forward that the guard has just let
  through, in SSR apps too.
- An address written while the browser goes back goes with the page being left. It took the place of a page pressed in
  the same moment.

API-compatible: `RouterInstance` only gains the optional `shownHref`, which the page stack of a CSR app answers.
