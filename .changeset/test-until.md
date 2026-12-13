---
"akanjs": patch
---

feat(test): `until` waits on a state in a test

`until(read, timeoutMs = 5_000, intervalMs = 50)` from `akanjs/test` calls `read`, sync or async, until it returns
something other than `undefined`, `null` or `false`, and resolves with that value, so a predicate settles on `true`
and a lookup on what it found, `0` included. Past `timeoutMs` it rejects with the last value read; an error `read`
throws rejects at once. A test waiting on a job, a queue or a projection no longer carries its own polling loop.

```ts
const job = await until(async () => {
  const found = await fetch.job(jobId);
  return found.status === "done" && found;
}, 30_000);
```

Upgrade: no step is needed.
