---
description: Tests: Bun's runner, one suite per module file, signal and component tests, and how to run them.
paths:
  - "apps/**/*.test.ts"
  - "apps/**/*.test.tsx"
  - "apps/**/*.spec.ts"
  - "apps/**/*.spec.tsx"
  - "libs/**/*.test.ts"
  - "libs/**/*.test.tsx"
  - "libs/**/*.spec.ts"
  - "libs/**/*.spec.tsx"
---

<!-- akan:generated -->

# Test Code

- Bun's runner (`bun:test`); colocated `*.test.ts` / `*.spec.ts`; tests of public contracts and edge
  cases. A placeholder `it` with a descriptive title is the floor; a security-relevant behaviour gets a real suite.
- Run `bun run akan test <pkg> [files]` from the root (`files`: its own tests, from the target or the root).
  Nothing else runs a signal or component test, or removes what tests leave in the temp folder. Plain `bun test`
  shares one global object across files, and from the root it breaks subprocess stdio pipes.
- `AKAN_TEST_INTERLEAVE=1` before it lets other calls in at every statement: it finds the updates two callers lose.
- Signal tests split in two: `<model>.signal.spec.ts` holds fixtures on `sampleOf(cnst.XInput)` with explicit
  `Promise<cnst.X>` returns and **no assertions**; `<model>.signal.test.ts` holds `describe("<Model> Signal")`,
  describe-scope `let` fixtures, one `beforeAll`, story-ordered `it`s, negatives via
  `await expect(p).rejects.toThrow()`. Each `fetch.clone()` reports its own address (`198.18.x.y`), so an `ip` rate
  limit counts it apart: clone once per simulated user, signup included (`clone({ clientIp })` names one).
- **One suite per module file**: `<model>.<role>.test.ts` beside the file it covers — never topic splits
  (`chatMessage.trim.signal.test.ts`); add a `describe`. A suite spanning modules goes in `srvkit/`
  (`libs/shared/srvkit/guards.signal.test.ts`), never the `lib/` root; `akan sync` refuses all three shapes. Only
  `akan verify` and `akan typecheck <app-or-lib>` typecheck tests and the `script/` files nothing imports.
- A module its `serve()` gates (`enabled`, `operationMode`) answers 404 `moduleNotMounted` in a signal test: mount it
  with `configureSignalTest({ enableModules: ["<module>"] })` (or `"@edge"`) atop the file, never through `process.env`.
- What all of an app's signal tests need goes in `srvkit/signalTest.spec.ts`, which runs before each file.
- A test with no test server whose code reads `getEnv()` (an adapter's send step) calls `configureTestEnv()` from
  `akanjs/test` atop the file; build the adapter as `Object.assign(new XApi(), { <injected>: … })`.
- A component: `<Component>.ui.test.tsx` beside it, `mount(<X />, { answers: { <endpoint>: … } })` from
  `akanjs/test/ui`, then `press`, `type`, `messages()`, `calls()`. A page: `akan preview`.
- Never sleep: `until(read, timeoutMs?)` from `akanjs/test` resolves with `read`'s first value other than `undefined`,
  `null` or `false` (0 is one: `list.length > 0`); `joined((policy) => fetch.subscribeX(room, onData, policy))` once a publish is heard.
  `configureSignalTest({ holdJobs: true })` holds the jobs on a clock.
- Signal tests are sandboxed (stand-in secrets, outside hosts refused): stub a provider's `fetch` with
  `stubOutbound(host, reply)`, read `outboundCalls()`; `--live` only by hand.
- Reach a live service with `getLiveService<XService>("x")` (`import type`) and run a job with
  `runInternal("x", "<job>")`, never a prototype swap.
- Delete an export only tests reference together with its test (`akan.global.test-only-export` of `akan quality scan`).
- Import `UserAgent` / `AdminAgent` from `lib/user/user.signal.spec.ts`, the one place agent types are re-typed.

**Verify endpoints with signal tests, not raw HTTP.** A query, mutation or slice is checked in memory by
`<model>.signal.test.ts` over `getOrSetupSignalTestFetch`: no running server, and it exercises `fetch.*`,
`view/edit/merge<Model>` and slice `init`/`list`/`insight`. The dev gateway prefixes routes with a locale, so a raw
path can redirect.
