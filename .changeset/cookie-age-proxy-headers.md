---
"akanjs": patch
"@akanjs/devkit": patch
---

Three things an app that picks its reader's language had to do by hand:

- `setCookie(key, value, { maxAge })` keeps a cookie that many seconds, in a native app's own store too.
- `router.keepLang(lang)` keeps a language for the next start, as `router.setLang` does, without moving the page.
  `LangChoice.cookieLine(lang)` from `akanjs/common` is the same cookie for a server to set.
- `AkanResponse.next({ response: { headers } })` and `AkanResponse.rewrite(url, { response })` put headers on the page
  a web proxy lets through. `Set-Cookie` and `Vary` add to the page's own and others replace them. An answer that sets
  a cookie is `private, no-store` unless the proxy names its `Cache-Control`.

API-compatible: every change adds an optional field or a new member; what existed behaves as before.
