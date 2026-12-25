---
"akanjs": patch
"@akanjs/devkit": patch
---

A signed-out visitor's mutation that is sent again under the same `Idempotency-Key` runs once, when the key is a random UUID
as `crypto.randomUUID()` makes it. The server remembers for 24 hours that the call was made, and never what it answered,
so a repeat gets 409: `base.error.idempotencyInFlight` while the first still runs, and the new `base.error.alreadyDone`
once it has ended. A checkout whose answer was lost can be told from one that failed:

```ts
const idempotencyKey = crypto.randomUUID(); // one for each checkout, the same for every try of it
try {
  await fetch.placeOrder(cart, { idempotencyKey });
} catch (error) {
  if (!Err.is(error, "base.error.alreadyDone")) throw error;
  // The order was placed; its answer was lost.
}
```

Pages and installed apps of 4.0.0 that set `retry` send such a call again by themselves under a key of this kind. It ran
twice; now they get the 409, and show the bare key, since they have no sentence for it. Under any other key (`order-1`) it still runs every time, since another visitor may send the same one. So does a mutation
that answers a `Response`, as a sign-in does. After a handler that threw, the next try runs it again. A signed-in caller's
repeat gets the first answer, as before.

`fetch` itself still sends a signed-out visitor's mutation once. It now does so too through a `fetch.clone({ origin })` for
another server, on a page with a session of its own: `retry` took that session for one the other server sees.

API-compatible: `base.error.alreadyDone` is a new key of the base dictionary; nothing that was there changes.
