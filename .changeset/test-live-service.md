---
"akanjs": patch
---

feat(test): a signal test reaches the live service and runs an internal job once

A test that needed the service its endpoints call, to call a method no endpoint exposes or to run a periodic job,
had to catch `this` by swapping a prototype method while an endpoint ran. `getLiveService<T>(refName)` from
`akanjs/test` returns the test server's instance of the service, the one endpoints and jobs reach. Imported with
`import type`, its type loads nothing before the server boots. `runInternal(refName, key)` runs one `cron`,
`interval`, `timeout`, `init` or `destroy` job of the module's internal now and resolves once it is done, whatever
its `serverMode` or `operationMode`, which decide only where it is scheduled. An unknown job is refused with
the names of the jobs the internal has. `AkanServer.getAdaptor("<module>Internal")` now returns a module's
internal, the instance its jobs run on.

```ts
import type { TaskService } from "./task.service";

await runInternal("task", "expireStale");
expect(await getLiveService<TaskService>("task").countStale()).toBe(0);
```

Upgrade: no step is needed. A test that caught a service through a prototype swap can call `getLiveService` instead.
