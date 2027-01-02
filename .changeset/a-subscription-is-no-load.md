---
"@akanjs/devkit": patch
---

`akan verify` no longer warns of `akan.ssr.client-mount-load` for an effect that only subscribes, such as `useEffect(() => fetch.subscribeSampled("all", onSample), [])`. A route cannot hold a subscription, so there was nothing to move.
