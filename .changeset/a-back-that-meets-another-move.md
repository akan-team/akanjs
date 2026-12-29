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

A page pressed while another slides in no longer shows an error where `setServerOrigin` opens a page that redirects in
the same moment.

With a navigation guard, writing an address no longer calls off two moves: the browser's own back or forward that the
guard has just let through, where the page writes by itself (in SSR apps too), and the page pressed while the browser
goes back, where the same press writes.
