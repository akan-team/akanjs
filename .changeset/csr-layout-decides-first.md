---
"akanjs": patch
---

In a phone or desktop app, a page whose layout sends a signed-out visitor to the sign-in page no longer shows "This page
could not be loaded" on the way there, and leaves no `render of page … failed` line in the log:

- A route guard that refuses with `router.replace()`, as an account helper may, refuses the first screen too. It used to
  be read as a guard that let the visitor in, so the page sent its reads and failed.
- A layout or page that redirects from its `.render()` draws nothing more until the move has landed. What fails under it
  meanwhile is neither shown nor logged, and a kept page asks again when the visitor is back.
- After `router.refresh()`, a page's failure waits for the layouts above it, which may be sending the visitor away.
- Back, while a redirect is still on its way, leaves the page that redirected for the one under it. It used to give up
  the redirect and stay on a blank page.

A page that fails for any other reason still shows its error with a retry and is logged once.

If your `libs/shared/webkit/cookie.ts` calls `router.replace(option.unauthorize)` in `getMe` and `getSelf`, change it to
`router.redirect(option.unauthorize)`: only a redirect tells the app that the page left behind draws nothing.
