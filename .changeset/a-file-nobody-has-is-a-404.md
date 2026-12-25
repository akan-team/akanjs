---
"akanjs": patch
---

An address no file and no page has is a 404, whatever its name:

- `/llms.txt`, `/manifest.json`, `/wp-login.php`, `/apple-touch-icon.png` and any other name with an extension answered
  200 with the front page, in a language called `llms.txt`: the first segment of a path was taken for a locale without
  being one. They answer a plain-text 404 now, and so does a path with a hidden folder (`/.git/config`), without a
  render. A person who opens such an address in a browser still gets the app's own not-found page.
- A page whose address holds a dot (`/user/jane.doe`) is found like any other: without its locale it is sent on or
  served by `localePrefix`, and a host bound to a base path serves it. Both were a 404.
- An address that does not decode (`/en/user/%E0%A4%A`) is a 404. It was a 500 with an error in the log.

API-compatible: the optional `decode` of `matchParts` may also answer `null`, for a segment that does not decode.
