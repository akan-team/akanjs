---
"akanjs": patch
---

A page whose first load was cut in the middle gets the rest as the line comes back. Its menu stood there and worked, while the list below kept its loading placeholder for good: a browser does not tell a page that its own document broke off, so nothing asked for what was missing. Once the browser reports the line back and nothing has come for five seconds, the page asks for that part again, in place, as it already did after a page change.
