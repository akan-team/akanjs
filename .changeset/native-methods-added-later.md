---
"@akanjs/native": patch
---

A plugin can gain a method without cutting installed apps off from web updates.

- An app takes a web update only when the update needs the same native API, and a new method changed it for every app with
  the plugin. A `native-plugin.json` can list such a method under `"optional"` too: it then stays out of the comparison.
- In an app from before the method, `isSupported("method")` is false and the call rejects with `UNSUPPORTED`, so a page
  asks first.
