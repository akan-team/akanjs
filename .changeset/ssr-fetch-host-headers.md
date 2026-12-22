---
"akanjs": patch
---

An app running behind a host (`option.hostApps`) now gets the host's caller on the `fetch.*` calls its pages make while rendering on the server. Those calls dropped the host's token and context headers, so a guard reading `HostContext.of(context)` answered 403 to a page that worked in the browser. The two headers now travel with the rest of the visitor's headers, only to the app's own API: a call aimed at another origin, a client cloned for one, or a call made with `forwardVisitor: false` sends neither, and a page request that did not come through the host has none to send.
