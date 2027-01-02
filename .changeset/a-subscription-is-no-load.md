---
"@akanjs/devkit": patch
---

`akan verify` no longer warns of `akan.ssr.client-mount-load` for an effect that only subscribes, such as `useEffect(() => fetch.subscribeSampled("all", onSample), [])`. A route cannot hold a subscription, so there was nothing to move. Nor does it warn where the effect sets up the page's socket, as with `fetch.ws.configure({ heartbeat })`.
