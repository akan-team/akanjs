---
"akanjs": patch
"@akanjs/devkit": patch
---

A signed-out visitor's mutation that is sent again under the same `Idempotency-Key` runs once, when the key is a random UUID
as `crypto.randomUUID()` makes it. The server remembers for 24 hours that the call was made, and never what it answered,
so a repeat gets 409: `base.error.idempotencyInFlight` while the first still runs, and the new `base.error.alreadyDone`
once it has ended. That says the first call is over, not how it went, so look the order up and do not place it again:

```ts
const idempotencyKey = crypto.randomUUID(); // one for each checkout, the same for every try of it
try {
  await fetch.placeOrder(cart, { idempotencyKey });
} catch (error) {
  if (!Err.is(error, "base.error.alreadyDone")) throw error;
  // An earlier try has ended and its answer was lost: look the order up by its cart or its phone number.
}
```

Pages and installed apps of 4.0.0 that set `retry` send such a call again by themselves under a key of this kind. It ran
twice; now they get the 409, and show the bare key, since they have no sentence for it. Under any other key (`order-1`)
it still runs every time, since another visitor may send the same one. So does a mutation that answers a `Response`, as a
sign-in does. After a handler that threw, the next try runs it again. A signed-in caller's repeat gets the first answer,
as before.

`fetch` itself sends a signed-out visitor's mutation once, whatever `retry` says, also through a `fetch.clone({ origin })` for
another server on a page with a session of its own. A server that calls another one gives its clone a `jwt`, or the call a
`token`, to have its mutations retried. A key of more than 256 characters answers 400; it was dropped, and the call ran
every time.

API-compatible: `base.error.alreadyDone` is a new key of the base dictionary; nothing that was there changes.
