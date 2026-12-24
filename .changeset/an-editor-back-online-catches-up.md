---
"akanjs": patch
---

In `libs/shared`, an editor shared through `useYjsRelay` catches up after its connection dropped. What the others typed
while the socket was away never reached it, and what its own person typed past the messages a closed socket keeps never
left it, so two people looked at different documents until one reloaded. Now the room's `onJoined` and `onResync` make it
ask the server for the stored document once more, take what it lacks and send what the server lacks.

Your transport has to hand those events on: `subscribe: (id, onFrame, events) => fetch.subscribe…(id, onFrame, events)`.
One that ignores the third argument works as before.

API-compatible: `YjsRelayTransport.subscribe` is called with a third argument, and `YjsRelayEvents` and
`YjsRelayProvider` are new in `@libs/shared/webkit`.
