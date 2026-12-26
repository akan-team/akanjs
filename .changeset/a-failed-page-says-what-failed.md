---
"akanjs": patch
---

In Firefox and Safari the console says what failed. When a page of the browser build could not be drawn, its guard threw or an MCP app view failed, the line in the console held nothing but places in the scripts there: "render of page 0 of /memo failed: H@http://…". The name and the message of the error now stand before them, as they always did in Chrome.

API-compatible: no name or option changed.
