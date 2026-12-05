---
"akanjs": minor
---

feat(akanjs): a host runs one hosted app as a process per tenant

`admit` can return `tenant` beside `context`. The host then starts a copy of the app for that tenant with the spec
`apps(name, tenant)` returns, so the spec's `env` names the tenant's folders (`AKAN_SQLITE_DIR`,
`AKAN_WORKSPACE_ROOT`) and the app's code reads and writes as if it were alone. Tenants share the app's URL; each
copy has its own socket, host token, idle stop and wake time, and a host that restarts starts a tenant's copy for
the wake time that copy left.

- `apps` as a function now gets the tenant as its second argument, `null` when `admit` named none.
- A tenant name is letters, digits, `-` and `_`. A tenant named while `apps` is a record answers 500 and logs why:
  a record's one spec would put every tenant on the same data.
- `admit` now runs before the app is looked up, so a caller it refuses gets its answer for a name that is not
  hosted too, instead of a 404 that told which names are.

Upgrade: no step is needed unless a test or a client relied on 404 for an unknown app name ahead of `admit`; it now
gets `admit`'s answer first.
