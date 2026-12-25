---
"akanjs": patch
---

A route parameter reads the same in every app, and four small clients no longer fail on ordinary input.

- `.param()` of a CSR page is decoded, as a server-rendered page's always was. After a reload, from a universal link or
  from a link written with `encodeURIComponent`, `/tag/홍길동` gave the page `%ED%99%8D…`, in web CSR, phone and desktop
  apps alike. A parameter is now decoded once wherever the page was opened from, so a value with `%`, `/` or `+` in it
  arrives as it was written. A page that decodes its parameter itself should stop.
- An address whose escapes are no text, such as `/user/%E0%A4%A`, is a page that does not exist: 404 from the server, the
  not-found page in a CSR app. The server answered 500, logged an error and reported it, so any scanner could fill an
  error log. A `%` that starts no escape is a percent sign, as in a query, so a link written `/tag/50% off` opens on the
  server too.
- `getAccount()` reads a token it cannot decode as signed out. A damaged session cookie, or an opaque bearer token of a
  monitor, failed the page with a 500. The token box of `Signal.Doc` stays open while a token is typed into it.
- `RestClient` ends a request at the caller's `signal`, beside its `timeout`, and sends a `Uint8Array`, a `Buffer`, a
  `DataView` or a `ReadableStream` as it is. The signal was ignored and bytes went out as JSON.
- `Field.Phone` and `formatPhone` take a Korean number that arrives whole: `01012345678`, `010 1234 5678` or
  `+82 10-1234-5678`, filled in by the browser or pasted, becomes `010-1234-5678`. It was refused for lacking dashes.
  The caret of `Field.Phone` stays where the person is typing when the dashes move, and another country's number is left
  as it is.

API-compatible: `matchParts` takes a `decode` that may also answer `null`, for a segment that matches no parameter; one
that answers a string keeps compiling.
