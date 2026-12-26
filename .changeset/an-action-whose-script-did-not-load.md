---
"akanjs": patch
---

A store action that needs a script which does not load says so in the person's language. An action that opens a part of the app late, by `import()`, showed the browser's own words while the server was down or after a deploy: "Failed to fetch dynamically imported module: https://…/say-3f1c.js". The toast now reads "This could not be loaded." Every other error of an action is worded as before.

API-compatible: no name or option changed.
