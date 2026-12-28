---
"akanjs": patch
---

Two notices that Akan.js draws by itself, in English only until now, come in English or Korean, as its other texts do. A
person who reads another language gets English, or Korean where that is the app's default locale.

- The page a visitor sees when no server can answer: "Backend is starting", "Backend dropped the connection",
  "Backend did not answer" and "The server is busy". Its language is found as for any other page: from the address,
  then the language the visitor chose, then the browser's `Accept-Language`. The page also names its language to
  screen readers. Status codes, headers and what a program is answered have not changed.
- What an MCP App shows in place of a screen, such as one the signed-in account may not see, in the language of the
  AI client it is shown in. The client and its model are still told the English sentence.
